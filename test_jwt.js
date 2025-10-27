const SERVER_URL = 'http://localhost:3000';

async function testJWTFlow() {
    console.log('--- Starting JWT Flow Test ---');
    try {
        // 1. Register/Login to get Token
        const username = 'JwtUser_' + Date.now();
        console.log(`1. Registering/Logging in as ${username}...`);

        // Register
        await fetch(`${SERVER_URL}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password: 'password123', publicKey: 'mock_pk_1' })
        });

        // Login
        const loginRes = await fetch(`${SERVER_URL}/api/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password: 'password123', publicKey: 'mock_pk_1' })
        });

        if (!loginRes.ok) throw new Error('Login failed');
        const loginData = await loginRes.json();

        if (!loginData.token) throw new Error('No token received on login');
        console.log('Token received:', loginData.token.substring(0, 20) + '...');

        // 2. Verify Session (Resume)
        console.log('2. Verifying Session (Resuming with new key)...');
        const verifyRes = await fetch(`${SERVER_URL}/api/verify-session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                token: loginData.token,
                publicKey: 'mock_pk_RESUMED' // simulating new key
            })
        });

        if (!verifyRes.ok) throw new Error('Session verification failed');
        const verifyData = await verifyRes.json();

        if (verifyData.username !== username) throw new Error('Username mismatch');
        if (verifyData.publicKey !== 'mock_pk_RESUMED') throw new Error('Public key not updated');

        console.log('Session Verified & Public Key Updated!');
        console.log('--- JWT TEST SUCCESSFUL ---');

    } catch (err) {
        console.error('--- JWT TEST FAILED ---');
        console.error(err);
        process.exit(1);
    }
}

testJWTFlow();
