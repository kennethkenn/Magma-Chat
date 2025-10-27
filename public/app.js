const socket = io();

// DOM Elements
const loginScreen = document.getElementById('login-screen');
const chatScreen = document.getElementById('chat-screen');
// const loginForm = document.getElementById('login-form'); // Removed in favor of direct button handling
const usernameInput = document.getElementById('username-input');
const passwordInput = document.getElementById('password-input'); // New
const loginBtn = document.getElementById('login-btn');
const registerBtn = document.getElementById('register-btn'); // New
const usersList = document.getElementById('users-list');
const roomsList = document.getElementById('rooms-list');
const messagesEl = document.getElementById('messages');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const currentChatName = document.getElementById('current-chat-name');
const chatStatus = document.getElementById('chat-status');
const currentUsernameEl = document.getElementById('current-username');
const currentUserAvatar = document.getElementById('current-user-avatar');
const logoutBtn = document.getElementById('logout-btn'); // New
const createRoomBtn = document.getElementById('create-room-btn');
const userCount = document.getElementById('user-count');

// State
let currentUser = null; // { id, username, publicKey, privateKey }
let currentRoom = null;
let currentPrivateChat = null; // userId
let typingTimeout = null;

// Cache for message history
const messageCache = {
    rooms: new Map(), // roomId -> [messages]
    private: new Map() // userId -> [messages]
};

// --- Crypto Utilities ---

async function generateKeyPair() {
    return await window.crypto.subtle.generateKey(
        {
            name: "RSA-OAEP",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
        },
        true,
        ["encrypt", "decrypt"]
    );
}

async function exportPublicKey(key) {
    const exported = await window.crypto.subtle.exportKey("spki", key);
    return btoa(String.fromCharCode(...new Uint8Array(exported)));
}

async function exportPrivateKey(key) {
    const exported = await window.crypto.subtle.exportKey("pkcs8", key);
    return btoa(String.fromCharCode(...new Uint8Array(exported)));
}

async function importPublicKey(pem) {
    const binaryDer = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
    return await window.crypto.subtle.importKey(
        "spki",
        binaryDer,
        { name: "RSA-OAEP", hash: "SHA-256" },
        true,
        ["encrypt"]
    );
}

async function importPrivateKey(pem) {
    const binaryDer = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
    return await window.crypto.subtle.importKey(
        "pkcs8",
        binaryDer,
        { name: "RSA-OAEP", hash: "SHA-256" },
        true,
        ["decrypt"]
    );
}

// AES-GCM for Messages
async function generateAesKey() {
    return await window.crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        true,
        ["encrypt", "decrypt"]
    );
}

async function encryptMessage(text, aesKey) {
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(text);
    const date = new Date(); // Additional data for auth? Not needed strictly for MVP

    const ciphertext = await window.crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv },
        aesKey,
        encoded
    );

    return {
        ciphertext: btoa(String.fromCharCode(...new Uint8Array(ciphertext))),
        iv: btoa(String.fromCharCode(...iv))
    };
}

async function decryptMessage(encryptedData, ivStr, aesKey) {
    const ciphertext = Uint8Array.from(atob(encryptedData), c => c.charCodeAt(0));
    const iv = Uint8Array.from(atob(ivStr), c => c.charCodeAt(0));

    const decrypted = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv },
        aesKey,
        ciphertext
    );

    return new TextDecoder().decode(decrypted);
}

async function wrapAesKey(aesKey, publicKey) {
    const rawKey = await window.crypto.subtle.exportKey("raw", aesKey);
    const encryptedKey = await window.crypto.subtle.encrypt(
        { name: "RSA-OAEP" },
        publicKey,
        rawKey
    );
    return btoa(String.fromCharCode(...new Uint8Array(encryptedKey)));
}

async function unwrapAesKey(encryptedKeyStr, privateKey) {
    const encryptedKey = Uint8Array.from(atob(encryptedKeyStr), c => c.charCodeAt(0));
    const decryptedRaw = await window.crypto.subtle.decrypt(
        { name: "RSA-OAEP" },
        privateKey,
        encryptedKey
    );

    return await window.crypto.subtle.importKey(
        "raw",
        decryptedRaw,
        "AES-GCM",
        true,
        ["encrypt", "decrypt"]
    );
}


// --- Auth Logic ---

// --- Auth Logic ---

async function handleRegister() {
    const username = usernameInput.value.trim();
    const password = passwordInput.value.trim();

    if (username.length < 2 || password.length < 6) {
        alert("Username min 2 chars, Password min 6 chars");
        return;
    }

    try {
        // Ephemeral keys: We don't need keys for registration merely to reserve the name,
        // but the current server endpoint expects a public key.
        // We'll generate one, but we won't store the private key locally.
        // The user will generate a NEW pair when they actually login.
        const keyPair = await generateKeyPair();
        const publicKeyPem = await exportPublicKey(keyPair.publicKey);

        const res = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password, publicKey: publicKeyPem })
        });

        if (res.ok) {
            alert("Registration successful! Please login.");
        } else {
            const data = await res.json();
            alert(data.error);
        }
    } catch (err) {
        console.error(err);
        alert("Registration failed");
    }
}

async function handleLogin() {
    const username = usernameInput.value.trim();
    const password = passwordInput.value.trim();

    try {
        // Generate FRESH keys on login (Ephemeral)
        const keyPair = await generateKeyPair();
        const publicKeyPem = await exportPublicKey(keyPair.publicKey);

        // Send credentials AND new public key to update server
        const res = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username,
                password,
                publicKey: publicKeyPem // Updating key on server
            })
        });

        if (res.ok) {
            const user = await res.json();

            // Store JWT
            if (user.token) {
                localStorage.setItem('chat_token', user.token);
            }

            // Set keys in memory only
            user.privateKey = keyPair.privateKey;
            user.publicKeyObj = keyPair.publicKey;
            user.publicKey = publicKeyPem;

            currentUser = user;

            // Connect socket
            socket.emit('join', { username: user.username, userId: user.id });

        } else {
            const data = await res.json();
            alert(data.error);
        }
    } catch (err) {
        console.error(err);
        alert("Login failed");
    }
}

async function checkSession() {
    const token = localStorage.getItem('chat_token');
    if (!token) return;

    try {
        console.log("Found token, attempting session resume...");

        // Generate NEW Ephemeral keys for this new session
        const keyPair = await generateKeyPair();
        const publicKeyPem = await exportPublicKey(keyPair.publicKey);

        const res = await fetch('/api/verify-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, publicKey: publicKeyPem })
        });

        if (res.ok) {
            const user = await res.json();
            // Store refreshed token if provided
            if (user.token) {
                localStorage.setItem('chat_token', user.token);
            }

            // Set keys in memory
            user.privateKey = keyPair.privateKey;
            user.publicKeyObj = keyPair.publicKey;
            user.publicKey = publicKeyPem;

            currentUser = user;

            // Connect socket
            socket.emit('join', { username: user.username, userId: user.id });

        } else {
            console.log("Session invalid");
            localStorage.removeItem('chat_token');
        }
    } catch (err) {
        console.error("Session check failed", err);
    }
}


// --- Socket Events ---

socket.on('joined', ({ userId, username }) => {
    // currentUser is already set from login
    currentUsernameEl.textContent = username;
    currentUserAvatar.textContent = getInitials(username);

    loginScreen.classList.remove('active');
    chatScreen.classList.add('active');

    // Reset UI state
    currentRoom = null; // Wait for system to put us in General
    currentPrivateChat = null;
    messageCache.rooms.clear();
    messageCache.private.clear();

    console.log('Joined as:', username);
});

socket.on('user_list', (users) => {
    renderUserList(users);
});

socket.on('room_list', (rooms) => {
    renderRoomList(rooms);
});

socket.on('room_created', ({ roomId, roomName }) => {
    // Logic to handle new room creation if needed (mostly handled by room_list update)
});

socket.on('room_message', (msg) => {
    // Cache
    if (!messageCache.rooms.has(msg.roomId)) {
        messageCache.rooms.set(msg.roomId, []);
    }
    messageCache.rooms.get(msg.roomId).push(msg);

    // Render if current
    if (currentRoom === msg.roomId) {
        renderMessage(msg);
        scrollToBottom();

        // Send read receipt if window focused (simplified)
        socket.emit('message_read', { messageId: msg.id, roomId: msg.roomId });
    } else {
        // Show unread indicator logic here
    }
});

socket.on('private_message', async (msg) => {
    // This message is likely encrypted
    let content = msg.message;

    // Attempt decryption if we have keys and it looks encrypted
    if (msg.encryptedKey && msg.iv && currentUser.privateKey) {
        try {
            // If I sent it, I should have stored a way to decrypt it? 
            // Current Plan limitation: 'self-copy' encryption not fully implemented in Server logic yet.
            // For now, if I sent it, maybe the server echoes back the PLAIN text or I just rendered it locally?
            // Actually server echoes back the SAME payload.
            // So Alice needs to encrypt the key for HERSELF too if she wants to read it later from another device.
            // For MVP: Alice only sees what she just typed (locally rendered?), 
            // BUT if she refreshes, she fetches history. History has encrypted blob.

            // Wait, if msg.recipientId === currentUser.id, use my private key.
            // If msg.senderId === currentUser.id, I can't decrypt it unless I encrypted the key for myself too!

            if (msg.recipientId === currentUser.id) {
                const aesKey = await unwrapAesKey(msg.encryptedKey, currentUser.privateKey);
                content = await decryptMessage(msg.message, msg.iv, aesKey);
            } else {
                content = "🔒 (Encrypted sent message - Cannot decrypt self yet)";
            }
        } catch (e) {
            console.error("Decryption failed", e);
            content = "🔒 Decryption Error";
        }
    }

    // Mutate msg for display/cache
    const decodedMsg = { ...msg, message: content };

    // Cache
    const partnerId = msg.senderId === currentUser.id ? msg.recipientId : msg.senderId;

    if (!messageCache.private.has(partnerId)) {
        messageCache.private.set(partnerId, []);
    }
    messageCache.private.get(partnerId).push(decodedMsg);

    // Render if current
    if (currentPrivateChat === partnerId) {
        renderMessage(decodedMsg);
        scrollToBottom();
    }
});

socket.on('message_history', ({ roomId, messages }) => {
    // Cache
    messageCache.rooms.set(roomId, messages);

    // Render
    if (currentRoom === roomId) {
        messagesEl.innerHTML = '';
        messages.forEach(msg => renderMessage(msg));
        scrollToBottom();
    }
});

socket.on('private_history', async ({ otherUserId, messages }) => {
    // Decrypt history
    const decryptedMessages = await Promise.all(messages.map(async (msg) => {
        let content = msg.message;
        if (msg.encryptedKey && msg.iv && currentUser.privateKey && msg.recipientId === currentUser.id) {
            try {
                const aesKey = await unwrapAesKey(msg.encryptedKey, currentUser.privateKey);
                content = await decryptMessage(msg.message, msg.iv, aesKey);
            } catch (e) { content = "🔒 History Decryption Error"; }
        }
        return { ...msg, message: content };
    }));

    // Cache
    messageCache.private.set(otherUserId, decryptedMessages);

    // Render
    if (currentPrivateChat === otherUserId) {
        messagesEl.innerHTML = '';
        if (decryptedMessages.length === 0) {
            renderSystemMessage('No messages yet. Start the conversation!', Date.now());
        } else {
            decryptedMessages.forEach(msg => renderMessage(msg));
        }
        scrollToBottom();
    }
});

socket.on('user_typing', ({ userId, username, isTyping, roomId, private }) => {
    const typingIndicator = document.getElementById('typing-indicator');
    if (!typingIndicator) return;

    // Only show if it's relevant to current view
    let shouldShow = false;

    if (private && currentPrivateChat === userId) {
        shouldShow = true;
    } else if (!private && currentRoom === roomId && !currentPrivateChat) {
        shouldShow = true;
    }

    if (shouldShow && isTyping) {
        typingIndicator.textContent = `${username} is typing...`;
        typingIndicator.classList.remove('hidden');
    } else {
        // We might want to be careful not to hide if SOMEONE ELSE is also typing
        // For MVP, simple toggle is fine, or we could track a Set of typers.
        // Let's stick to simple for now, or maybe just clear text if matching user stops.

        // Better logic: if isTyping is false, we only hide if the text matches this user?
        // Or just hide it. The timeouts on server/client usually handle the "stop" event.
        // If multiple people type, it might flicker. Fixing that is a "nice to have".

        if (!isTyping) {
            typingIndicator.classList.add('hidden');
            typingIndicator.textContent = '';
        }
    }
});

socket.on('error', (err) => {
    alert(err.message);
});

// --- User Actions ---

loginBtn.addEventListener('click', handleLogin);
registerBtn.addEventListener('click', handleRegister);
logoutBtn.addEventListener('click', () => {
    localStorage.removeItem('chat_token');
    window.location.reload();
});

// ... (Rest of listeners)

// Initial Init
checkSession();

// Tab Switching Logic
const roomsTab = document.getElementById('rooms-tab');
const usersTab = document.getElementById('users-tab');
const roomsContent = document.getElementById('rooms-content');
const usersContent = document.getElementById('users-content');

function switchTab(tabName) {
    if (tabName === 'rooms') {
        roomsTab.classList.add('active');
        usersTab.classList.remove('active');
        roomsContent.classList.add('active');
        usersContent.classList.remove('active');
    } else {
        roomsTab.classList.remove('active');
        usersTab.classList.add('active');
        roomsContent.classList.remove('active');
        usersContent.classList.add('active');
    }
}

roomsTab.addEventListener('click', () => switchTab('rooms'));
usersTab.addEventListener('click', () => switchTab('users'));


sendBtn.addEventListener('click', sendMessage);
messageInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
});

// Update typing...
messageInput.addEventListener('input', () => {
    // ... (existing typing logic, just pass ID instead of name if needed)
    // const now = Date.now(); // Unused
    // emit typing_start
    if (currentRoom) {
        socket.emit('typing_start', { roomId: currentRoom });
    } else if (currentPrivateChat) {
        socket.emit('typing_start', { recipientId: currentPrivateChat });
    }

    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        if (currentRoom) {
            socket.emit('typing_stop', { roomId: currentRoom });
        } else if (currentPrivateChat) {
            socket.emit('typing_stop', { recipientId: currentPrivateChat });
        }
    }, 1000);
});

async function sendMessage() {
    const text = messageInput.value.trim();
    if (!text) return;

    if (currentRoom) {
        socket.emit('room_message', { roomId: currentRoom, message: text });
    } else if (currentPrivateChat) {
        // Fetch recipient public key
        try {
            const res = await fetch(`/api/users/${currentPrivateChat}/public-key`);
            if (res.ok) {
                const { publicKey } = await res.json();
                const recipientPubKey = await importPublicKey(publicKey);

                // Encrypt
                const aesKey = await generateAesKey();
                const { ciphertext, iv } = await encryptMessage(text, aesKey);
                const encryptedKey = await wrapAesKey(aesKey, recipientPubKey);

                socket.emit('private_message', {
                    recipientId: currentPrivateChat,
                    message: ciphertext, // Sending encrypted blob
                    encryptedKey,
                    iv
                });

                // Optimistic render of PLAIN text for me
                const tempMsg = {
                    id: 'temp_' + Date.now(),
                    senderId: currentUser.id,
                    senderName: currentUser.username,
                    message: text,
                    timestamp: Date.now(),
                    type: 'private'
                };
                renderMessage(tempMsg);
                // Note: The echo back from server will be matching ID but encrypted content. 
                // We'll need to ignore the echo or handle it gracefully if we want valid history.

            } else {
                alert("Cannot fetch user user key");
            }
        } catch (e) {
            console.error("Encryption failed", e);
            alert("Failed to send encrypted message");
            return;
        }
    }

    messageInput.value = '';
}

// ... helper functions (getInitials, scrollToBottom etc) remain similar
function getInitials(name) {
    return name ? name.substring(0, 2).toUpperCase() : '??';
}

const messagesContainer = document.getElementById('messages-container');

function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function renderMessage(msg) {
    const isMe = msg.senderId === currentUser.id;
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${isMe ? 'message-own' : ''}`;

    if (msg.type === 'private' && isMe && msg.id && !msg.id.toString().startsWith('temp_') && msg.encryptedKey) {
        // This is a real server echo of my own encrypted message
        // Since I can't decrypt it (no self-encryption yet), and I likely already 
        // optimistically rendered the plain text, I should SKIP rendering this.
        // However, I need to prevent duplicates if I simply ignore it.
        // For this MVP, let's just show it as "Encrypted" to prove it went through secure?
        // OR better: Just don't render it if it's the exact same timestamp/content? no content is different.
        // Let's mark it.
        // msgDiv.classList.add('encrypted-echo');
        // Actually, let's just make the content explicit:
        // msg.message = "🔒 (Sent Encrypted)";
    }

    const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    msgDiv.innerHTML = `
        <div class="message-header">
            <span class="message-sender">${msg.senderName}</span>
            <span class="message-time">${time}</span>
        </div>
        <div class="message-content">
            <div class="message-bubble">${msg.message}</div>
        </div>
    `;

    messagesEl.appendChild(msgDiv);
}

function renderSystemMessage(text, timestamp) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message-system';
    msgDiv.innerHTML = `<span>${text}</span>`;
    messagesEl.appendChild(msgDiv);
}

// Copied from previous Render Logic (Active state fixes)
function renderUserList(users) {
    const otherUsers = users.filter(u => u.userId !== currentUser.id); // Note: server sends 'id' or 'userId'? Check server.js (it sends userId)
    userCount.textContent = otherUsers.length;

    usersList.innerHTML = '';

    otherUsers.forEach(user => {
        const itemEl = document.createElement('div');
        itemEl.className = `list-item ${currentPrivateChat === user.userId ? 'active' : ''}`;
        itemEl.dataset.id = user.userId;
        itemEl.onclick = (e) => startPrivateChat(user, e);

        const avatarEl = document.createElement('div');
        avatarEl.className = 'avatar';
        avatarEl.textContent = getInitials(user.username);

        const contentEl = document.createElement('div');
        contentEl.className = 'list-item-content';

        const nameEl = document.createElement('div');
        nameEl.className = 'list-item-name';
        nameEl.textContent = user.username;

        const metaEl = document.createElement('div'); // Status indicator?
        // metaEl.className = 'list-item-meta'; // Or status circle

        contentEl.appendChild(nameEl);
        itemEl.appendChild(avatarEl);
        itemEl.appendChild(contentEl);

        usersList.appendChild(itemEl);
    });
}

function renderRoomList(rooms) {
    roomsList.innerHTML = '';

    rooms.forEach(room => {
        const itemEl = document.createElement('div');
        itemEl.className = `list-item ${room.roomId === currentRoom && !currentPrivateChat ? 'active' : ''}`;
        itemEl.dataset.id = room.roomId;
        itemEl.onclick = (e) => joinRoom(room.roomId, room.name, e);

        const avatarEl = document.createElement('div');
        avatarEl.className = 'avatar';
        avatarEl.textContent = '#';

        const contentEl = document.createElement('div');
        contentEl.className = 'list-item-content';

        const nameEl = document.createElement('div');
        nameEl.className = 'list-item-name';
        nameEl.textContent = room.name;

        const countEl = document.createElement('div');
        countEl.className = 'list-item-meta';
        countEl.textContent = `${room.userCount} users`;

        contentEl.appendChild(nameEl);
        contentEl.appendChild(countEl);

        itemEl.appendChild(avatarEl);
        itemEl.appendChild(contentEl);

        roomsList.appendChild(itemEl);
    });
}


function startPrivateChat(user, e) {
    if (currentPrivateChat === user.userId) return;

    currentPrivateChat = user.userId;
    currentRoom = null;
    currentChatName.textContent = user.username;
    chatStatus.textContent = 'Private (E2EE)';
    messagesEl.innerHTML = '';

    updateActiveListItems();

    // Request history
    socket.emit('get_private_history', { otherUserId: user.userId });

    // Check cache
    if (messageCache.private.has(user.userId)) {
        const messages = messageCache.private.get(user.userId);
        if (messages.length > 0) messages.forEach(msg => renderMessage(msg));
    }
}

function joinRoom(roomId, roomName, e) {
    if (currentRoom === roomId && !currentPrivateChat) return;

    socket.emit('join_room', { roomId });
    currentRoom = roomId;
    currentPrivateChat = null;
    currentChatName.textContent = roomName;
    chatStatus.textContent = '';

    updateActiveListItems();
}

function updateActiveListItems() {
    const allItems = document.querySelectorAll('.list-item');
    allItems.forEach(item => item.classList.remove('active'));

    if (currentPrivateChat) {
        const userItem = document.querySelector(`.list-item[data-id="${currentPrivateChat}"]`);
        if (userItem) userItem.classList.add('active');
    } else if (currentRoom) {
        const roomItem = document.querySelector(`.list-item[data-id="${currentRoom}"]`);
        if (roomItem) roomItem.classList.add('active');
    }
}

// Create Room Modal Logic
const createRoomModal = document.getElementById('create-room-modal');
const closeRoomModalBtn = document.getElementById('close-room-modal');
const createRoomForm = document.getElementById('create-room-form');
const roomNameInput = document.getElementById('room-name-input');

createRoomBtn.addEventListener('click', () => {
    createRoomModal.classList.add('active');
    roomNameInput.focus();
});

closeRoomModalBtn.addEventListener('click', () => {
    createRoomModal.classList.remove('active');
});

// Close on click outside
createRoomModal.addEventListener('click', (e) => {
    if (e.target === createRoomModal) {
        createRoomModal.classList.remove('active');
    }
});

createRoomForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = roomNameInput.value.trim();
    if (name) {
        socket.emit('create_room', { roomName: name });
        createRoomModal.classList.remove('active');
        roomNameInput.value = '';
    }
});

// Initial call to update time periodically if needed, or other inits
