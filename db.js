const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dbPath = path.resolve(__dirname, 'chat.db');
const db = new sqlite3.Database(dbPath);

function initDatabase() {
    return new Promise((resolve, reject) => {
        db.serialize(() => {
            // Users table
            db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        public_key TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`);

            // Rooms table
            db.run(`CREATE TABLE IF NOT EXISTS rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(created_by) REFERENCES users(id)
      )`);

            // Messages table
            // content is now optional because it might be null for E2EE if we just store encrypted blobs elsewhere
            // But we'll use 'content' to store the encrypted ciphertext for private messages
            // For public rooms, it can be plain text (or we can enforce E2EE there too, but stick to private for now)
            db.run(`CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id INTEGER NOT NULL,
        room_id INTEGER,
        recipient_id INTEGER,
        content TEXT NOT NULL,
        iv TEXT,
        encrypted_key TEXT,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        is_read BOOLEAN DEFAULT 0,
        FOREIGN KEY(sender_id) REFERENCES users(id),
        FOREIGN KEY(room_id) REFERENCES rooms(id),
        FOREIGN KEY(recipient_id) REFERENCES users(id)
      )`, (err) => {
                if (err) reject(err);
                else {
                    // Create general room if not exists
                    db.run(`INSERT OR IGNORE INTO rooms (name) VALUES ('General')`, (err) => {
                        if (err) reject(err);
                        else resolve();
                    });
                }
            });
        });
    });
}

// Database Helper Methods

function createUser(username, passwordHash, publicKey) {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO users (username, password_hash, public_key) VALUES (?, ?, ?)`,
            [username, passwordHash, publicKey],
            function (err) {
                if (err) reject(err);
                else resolve(this.lastID);
            }
        );
    });
}

function getUserByUsername(username) {
    return new Promise((resolve, reject) => {
        db.get(
            `SELECT * FROM users WHERE username = ?`,
            [username],
            (err, row) => {
                if (err) reject(err);
                else resolve(row);
            }
        );
    });
}

function getUserById(id) {
    return new Promise((resolve, reject) => {
        db.get(`SELECT id, username, public_key FROM users WHERE id = ?`, [id], (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

function createMessage({ senderId, roomId, recipientId, content, iv, encryptedKey }) {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO messages (sender_id, room_id, recipient_id, content, iv, encrypted_key, timestamp) 
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [senderId, roomId, recipientId, content, iv, encryptedKey, Date.now()],
            function (err) {
                if (err) reject(err);
                else resolve(this.lastID);
            }
        );
    });
}

function getRoomMessages(roomId) {
    return new Promise((resolve, reject) => {
        db.all(
            `SELECT m.id, m.content, m.sender_id, m.timestamp, m.iv, m.encrypted_key, u.username as sender_name 
       FROM messages m 
       JOIN users u ON m.sender_id = u.id 
       WHERE m.room_id = ? 
       ORDER BY m.timestamp ASC`,
            [roomId],
            (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            }
        );
    });
}

function getPrivateMessages(userId1, userId2) {
    return new Promise((resolve, reject) => {
        db.all(
            `SELECT m.id, m.content, m.sender_id, m.recipient_id, m.timestamp, m.iv, m.encrypted_key, u.username as sender_name 
       FROM messages m 
       JOIN users u ON m.sender_id = u.id 
       WHERE (m.sender_id = ? AND m.recipient_id = ?) 
          OR (m.sender_id = ? AND m.recipient_id = ?)
       ORDER BY m.timestamp ASC`,
            [userId1, userId2, userId2, userId1],
            (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            }
        );
    });
}

function getRooms() {
    return new Promise((resolve, reject) => {
        db.all(`SELECT * FROM rooms`, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

function createRoom(name, createdBy) {
    return new Promise((resolve, reject) => {
        db.run(`INSERT INTO rooms (name, created_by) VALUES (?, ?)`, [name, createdBy], function (err) {
            if (err) reject(err);
            else resolve(this.lastID);
        });
    });
}

module.exports = {
    initDatabase,
    createUser,
    getUserByUsername,
    getUserById,
    createMessage,
    getRoomMessages,
    getPrivateMessages,
    getRooms,
    createRoom,
    updateUserPublicKey
};

function updateUserPublicKey(userId, publicKey) {
    return new Promise((resolve, reject) => {
        db.run(
            `UPDATE users SET public_key = ? WHERE id = ?`,
            [publicKey, userId],
            (err) => {
                if (err) reject(err);
                else resolve();
            }
        );
    });
}
