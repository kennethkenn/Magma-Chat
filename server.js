const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken'); // NEW
const db = require('./db');
const JWT_SECRET = 'super-secret-key-change-in-production'; // NEW

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = 3000;

// Initialize Database
db.initDatabase()
  .then(() => console.log('Database initialized'))
  .catch(err => console.error('Database initialization failed:', err));

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json()); // Parse JSON bodies

// In-memory state for active connections (socketId -> userId)
// We still need this to know who is online RIGHT NOW, but data is in DB
const activeUsers = new Map(); // socketId -> { userId, username, currentRoom }
const roomUsers = new Map();   // roomId -> Set(userId)

// --- REST API for Auth ---

app.post('/api/register', async (req, res) => {
  const { username, password, publicKey } = req.body;

  if (!username || !password || username.length < 2 || password.length < 6) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }

  try {
    const existingUser = await db.getUserByUsername(username);
    if (existingUser) {
      return res.status(409).json({ error: 'Username already taken' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const userId = await db.createUser(username, passwordHash, publicKey);

    res.status(201).json({ id: userId, username });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password, publicKey } = req.body;

  try {
    const user = await db.getUserByUsername(username);
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Update Public Key for Ephemeral E2EE
    if (publicKey) {
      await db.updateUserPublicKey(user.id, publicKey);
      user.public_key = publicKey;
    }

    // Generate JWT
    const token = jwt.sign(
      { userId: user.id, username: user.username },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      id: user.id,
      username: user.username,
      publicKey: user.public_key,
      token
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ... (rest of API) ...

app.post('/api/verify-session', async (req, res) => {
  const { token, publicKey } = req.body;

  if (!token) return res.status(401).json({ error: 'No token provided' });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await db.getUserById(decoded.userId);

    if (!user) return res.status(404).json({ error: 'User not found' });

    // User is valid, update public key if provided (session resume)
    if (publicKey) {
      await db.updateUserPublicKey(user.id, publicKey);
      user.public_key = publicKey;
    }

    res.json({
      id: user.id,
      username: user.username,
      publicKey: user.public_key,
      token // Return existing token (or could refresh)
    });
  } catch (err) {
    console.error('Session verify error:', err);
    res.status(401).json({ error: 'Invalid or expired token' });
  }
});

app.get('/api/users/:id/public-key', async (req, res) => {
  try {
    const user = await db.getUserById(req.params.id);
    if (user) {
      res.json({ publicKey: user.public_key });
    } else {
      res.status(404).json({ error: 'User not found' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Socket.IO Logic ---

io.on('connection', (socket) => {
  console.log(`New connection: ${socket.id}`);

  socket.on('join', async ({ username, userId }) => {
    // ... (join logic remains same)
    let dbUser;
    if (userId) {
      dbUser = await db.getUserById(userId);
    } else {
      dbUser = await db.getUserByUsername(username);
    }

    if (!dbUser) {
      socket.emit('error', { message: 'Authentication failed' });
      return;
    }

    const safeUsername = dbUser.username;
    const safeUserId = dbUser.id;

    // Track active connection
    activeUsers.set(socket.id, {
      userId: safeUserId,
      username: safeUsername,
      currentRoom: null
    });

    // Join General room automatically
    const rooms = await db.getRooms();
    let generalRoom = rooms.find(r => r.name === 'General');
    const roomId = generalRoom ? generalRoom.id : 1;

    joinRoom(socket, roomId, generalRoom ? generalRoom.name : 'General');

    socket.emit('joined', {
      userId: safeUserId,
      username: safeUsername
    });

    broadcastUserList();
    broadcastRoomList();
  });

  socket.on('join_room', async ({ roomId }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    const rooms = await db.getRooms();
    const room = rooms.find(r => r.id === roomId);
    if (room) {
      joinRoom(socket, roomId, room.name);
    }
  });

  socket.on('create_room', async ({ roomName }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    try {
      const roomId = await db.createRoom(roomName, user.userId);
      broadcastRoomList();
      socket.emit('room_created', { roomId, roomName });
      joinRoom(socket, roomId, roomName);
    } catch (err) {
      socket.emit('error', { message: 'Failed to create room' });
    }
  });

  socket.on('message_read', ({ messageId, roomId }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    if (roomId) {
      socket.to(roomId).emit('message_read_receipt', {
        messageId,
        userId: user.userId,
        username: user.username
      });
    }
  });

  socket.on('room_message', async ({ roomId, message }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    try {
      const msgId = await db.createMessage({
        senderId: user.userId,
        roomId,
        content: message,
        timestamp: Date.now()
      });
      const msgData = {
        id: msgId,
        senderId: user.userId,
        senderName: user.username,
        roomId,
        message,
        timestamp: Date.now(),
        type: 'room'
      };
      io.to(roomId).emit('room_message', msgData);
    } catch (err) {
      console.error('Message error:', err);
    }
  });

  socket.on('private_message', async ({ recipientId, message, encryptedKey, iv }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    try {
      // Ephemeral: Do not save to DB
      const msgData = {
        id: 'ephemeral_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
        senderId: user.userId,
        senderName: user.username,
        recipientId,
        message,
        iv,
        encryptedKey,
        timestamp: Date.now(),
        type: 'private'
      };

      let recipientFound = false;
      for (const [sId, u] of activeUsers.entries()) {
        if (u.userId === recipientId) {
          io.to(sId).emit('private_message', msgData);
          recipientFound = true;
        }
      }
      // No echo back for ephemeral
    } catch (err) {
      console.error('Private message error:', err);
    }
  });

  socket.on('get_private_history', async ({ otherUserId }) => {
    socket.emit('private_history', { otherUserId, messages: [] });
  });

  socket.on('typing_start', ({ roomId, recipientId }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    if (roomId) {
      socket.to(roomId).emit('user_typing', {
        roomId,
        userId: user.userId,
        username: user.username,
        isTyping: true
      });
    } else if (recipientId) {
      for (const [sId, u] of activeUsers.entries()) {
        if (u.userId === recipientId) {
          io.to(sId).emit('user_typing', {
            userId: user.userId,
            username: user.username,
            isTyping: true,
            private: true
          });
        }
      }
    }
  });

  socket.on('typing_stop', ({ roomId, recipientId }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    if (roomId) {
      socket.to(roomId).emit('user_typing', {
        roomId,
        userId: user.userId,
        username: user.username,
        isTyping: false
      });
    } else if (recipientId) {
      for (const [sId, u] of activeUsers.entries()) {
        if (u.userId === recipientId) {
          io.to(sId).emit('user_typing', {
            userId: user.userId,
            username: user.username,
            isTyping: false,
            private: true
          });
        }
      }
    }
  });

  socket.on('disconnect', () => {
    const user = activeUsers.get(socket.id);
    if (user) {
      console.log(`User ${user.username} disconnected`);
      if (user.currentRoom) {
        io.to(user.currentRoom).emit('system_message', {
          roomId: user.currentRoom,
          message: `${user.username} left`,
          timestamp: Date.now()
        });
        if (roomUsers.has(user.currentRoom)) {
          roomUsers.get(user.currentRoom).delete(user.userId);
        }
      }
      activeUsers.delete(socket.id);
      broadcastUserList();
    }
  });

});

async function joinRoom(socket, roomId, roomName) {
  const user = activeUsers.get(socket.id);
  if (!user) return;

  // Leave current
  if (user.currentRoom) {
    socket.leave(user.currentRoom);
    if (roomUsers.has(user.currentRoom)) {
      roomUsers.get(user.currentRoom).delete(user.userId);
    }
  }

  // Join new
  socket.join(roomId);
  user.currentRoom = roomId;

  if (!roomUsers.has(roomId)) {
    roomUsers.set(roomId, new Set());
  }
  roomUsers.get(roomId).add(user.userId);

  // Send history
  try {
    const messages = await db.getRoomMessages(roomId);
    // Format
    const formatted = messages.map(m => ({
      id: m.id,
      senderId: m.sender_id,
      senderName: m.sender_name,
      roomId,
      message: m.content,
      timestamp: m.timestamp,
      type: 'room'
    }));

    socket.emit('message_history', {
      roomId,
      messages: formatted
    });
  } catch (err) {
    console.error('Room history error:', err);
  }

  io.to(roomId).emit('system_message', {
    roomId,
    message: `${user.username} joined`,
    timestamp: Date.now()
  });

  broadcastRoomList();
}

function broadcastUserList() {
  // We want to broadcast a list of unique online users
  // activeUsers is Map<socketId, User>
  // We need unique users
  const uniqueUsers = new Map();
  for (const u of activeUsers.values()) {
    uniqueUsers.set(u.userId, { userId: u.userId, username: u.username });
  }

  io.emit('user_list', Array.from(uniqueUsers.values()));
}

async function broadcastRoomList() {
  try {
    const rooms = await db.getRooms();
    // Decorate with user counts
    const roomList = rooms.map(r => {
      const count = roomUsers.has(r.id) ? roomUsers.get(r.id).size : 0;
      return {
        roomId: r.id,
        name: r.name,
        userCount: count
      };
    });
    io.emit('room_list', roomList);
  } catch (err) {
    console.error('Room list error:', err);
  }
}

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
