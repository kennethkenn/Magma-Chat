const io = require('socket.io-client');

const SERVER_URL = 'http://localhost:3000';

async function register(username, password) {
    const res = await fetch(`${SERVER_URL}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            username,
            password,
            publicKey: 'mock_public_key_' + username
        })
    });

    if (res.status === 409) return { error: 'User already exists' }; // Accept existing users for re-runs
    if (!res.ok) throw new Error(`Register failed: ${res.statusText}`);
    return await res.json();
}

async function login(username, password) {
    const res = await fetch(`${SERVER_URL}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });

    if (!res.ok) throw new Error(`Login failed: ${res.statusText}`);
    return await res.json();
}

function connectSocket(user) {
    return new Promise((resolve, reject) => {
        const socket = io(SERVER_URL);

        socket.on('connect', () => {
            console.log(`Socket connected for ${user.username}`);
            // New join event expects username and/or userId
            socket.emit('join', { username: user.username, userId: user.id });
        });

        socket.on('joined', (data) => {
            console.log(`User ${user.username} joined chat`);
            resolve(socket);
        });

        socket.on('error', (err) => {
            console.error('Socket error:', err);
            reject(err);
        });
    });
}

async function runTests() {
    console.log('--- Starting Auth & E2EE Verification ---');

    try {
        // 1. Register Users
        console.log('\n1. Registering Users...');
        await register('AliceAuth', 'password123');
        await register('BobAuth', 'password123');
        console.log('Registration complete (or users existed).');

        // 2. Login Users
        console.log('\n2. Logging in...');
        const alice = await login('AliceAuth', 'password123');
        const bob = await login('BobAuth', 'password123');
        console.log('Login successful:', alice.username, bob.username);

        // 3. Connect Sockets
        console.log('\n3. Connecting Sockets...');
        const aliceSocket = await connectSocket(alice);
        const bobSocket = await connectSocket(bob);

        // 4. Send "Encrypted" Message
        console.log('\n4. Testing Private Message...');
        const mockEncryptedContent = 'BASE64_ENCRYPTED_BLOB';
        const mockIv = 'BASE64_IV';
        const mockKey = 'BASE64_ENCRYPTED_KEY';

        const receivePromise = new Promise((resolve, reject) => {
            bobSocket.on('private_message', (msg) => {
                if (msg.senderId === alice.id && msg.message === mockEncryptedContent) {
                    console.log('Bob received encrypted message!');
                    resolve();
                }
            });
            setTimeout(() => reject(new Error('Timeout waiting for message')), 2000);
        });

        aliceSocket.emit('private_message', {
            recipientId: bob.id,
            message: mockEncryptedContent,
            iv: mockIv,
            encryptedKey: mockKey
        });

        await receivePromise;

        // 5. Test History
        console.log('\n5. Testing History Retrieval...');
        const historyPromise = new Promise((resolve, reject) => {
            bobSocket.on('private_history', ({ messages }) => {
                const found = messages.some(m => m.message === mockEncryptedContent);
                if (found) {
                    console.log('Encrypted message found in history!');
                    resolve();
                } else {
                    reject(new Error('Message not found in history'));
                }
            });
            setTimeout(() => reject(new Error('Timeout waiting for history')), 2000);
        });

        bobSocket.emit('get_private_history', { otherUserId: alice.id });
        await historyPromise;

        console.log('\n--- VERIFICATION SUCCESSFUL ---');
        aliceSocket.disconnect();
        bobSocket.disconnect();
        process.exit(0);

    } catch (err) {
        console.error('\n--- VERIFICATION FAILED ---');
        console.error(err);
        process.exit(1);
    }
}

runTests();
