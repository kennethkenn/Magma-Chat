const io = require('socket.io-client');

const SERVER_URL = 'http://localhost:3000';

function connectUser(username) {
    return new Promise((resolve, reject) => {
        const socket = io(SERVER_URL);

        socket.on('connect', () => {
            console.log(`Socket connected for ${username}`);
            socket.emit('join', { username });
        });

        socket.on('joined', (data) => {
            console.log(`User ${username} joined successfully`);
            resolve({ socket, ...data });
        });

        socket.on('error', (err) => {
            console.error(`User ${username} error:`, err);
            if (err.message === 'Username already taken') {
                resolve({ socket, error: 'Username already taken' });
            } else {
                reject(err);
            }
        });
    });
}

async function runTests() {
    console.log('--- Starting Verification ---');

    try {
        // Test 1: Connect User A
        console.log('\nTest 1: User Connection');
        const userA = await connectUser('Alice');
        if (!userA.userId) throw new Error('Alice failed to join');

        // Test 2: Connect User B
        const userB = await connectUser('Bob');
        if (!userB.userId) throw new Error('Bob failed to join');

        // Test 3: Duplicate Username
        console.log('\nTest 3: Duplicate Username Prevention');
        const duplicateUser = await connectUser('Alice');
        if (duplicateUser.error !== 'Username already taken') {
            throw new Error('Duplicate username check failed');
        } else {
            console.log('Duplicate username correctly rejected');
            duplicateUser.socket.disconnect();
        }

        // Test 4: Private Message Persistence
        console.log('\nTest 4: Private Message Persistence');
        const messageContent = 'Hello Bob, this is a distinct message!';

        // Setup listener on B
        const messageReceivedPromise = new Promise((resolve) => {
            userB.socket.once('private_message', (msg) => {
                if (msg.message === messageContent && msg.senderName === 'Alice') {
                    console.log('Bob received private message');
                    resolve(true);
                }
            });
        });

        userA.socket.emit('private_message', {
            recipientId: userB.userId,
            message: messageContent
        });

        await messageReceivedPromise;

        // Test 5: Message History Retrieval
        console.log('\nTest 5: History Retrieval');
        // Bob disconnects and reconnects
        userB.socket.disconnect();
        console.log('Bob disconnected, reconnecting...');

        // Wait a bit
        await new Promise(r => setTimeout(r, 500));

        const userB2 = await connectUser('Bob');

        // Request history with Alice
        const historyPromise = new Promise((resolve) => {
            userB2.socket.once('private_history', (data) => {
                const found = data.messages.some(m => m.message === messageContent);
                if (found) {
                    console.log('History retrieved successfully containing the message');
                    resolve(true);
                } else {
                    console.error('Message not found in history');
                    console.log('History:', data.messages);
                    resolve(false);
                }
            });
        });

        userB2.socket.emit('get_private_history', { otherUserId: userA.userId });

        const historySuccess = await historyPromise;
        if (!historySuccess) throw new Error('History retrieval failed');

        console.log('\n--- Verification Successful ---');

        // Cleanup
        userA.socket.disconnect();
        userB2.socket.disconnect();
        process.exit(0);

    } catch (err) {
        console.error('\n--- Verification Failed ---');
        console.error(err);
        process.exit(1);
    }
}

runTests();
