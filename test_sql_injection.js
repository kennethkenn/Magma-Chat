// Native fetch is available in Node.js v18+

const SERVER_URL = 'http://localhost:3000';

async function testSQLInjection() {
    console.log('--- Starting SQL Injection Resilience Test ---');

    console.log('1. Attempting Login Bypass with "\' OR \'1\'=\'1" ...');
    try {
        const res = await fetch(`${SERVER_URL}/api/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: "' OR '1'='1",
                password: "any_password",
                publicKey: "fake_key"
            })
        });

        if (res.status === 401) {
            console.log('✅ Attack Failed: Server returned 401 Unauthorized as expected.');
        } else if (res.ok) {
            console.error('❌ Attack SUCCESSFUL: Server allowed login!');
            const data = await res.json();
            console.log('Leaked Data:', data);
            process.exit(1);
        } else {
            console.log(`ℹ️ Server responded with status: ${res.status} (Likely generic error handling, which is good)`);
        }

    } catch (err) {
        console.error('Request failed:', err);
    }

    console.log('\n2. Attempting Registration with Injection Username ...');
    try {
        // Trying to create a user that might mess up the table if not escaped
        const injectionUsername = "hackUser'); DROP TABLE users; --";
        const res = await fetch(`${SERVER_URL}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: injectionUsername,
                password: "password123",
                publicKey: "fake_key"
            })
        });

        const data = await res.json();

        // If it successfully created the user with that literal weird name, it is SECURE.
        // If it failed with a SQL error, it might be vulnerable (or just invalid chars).
        // If the table is gone, well, we have a problem.

        if (res.status === 201) {
            console.log('✅ Registration treated input as literal string.');
            console.log(`   Created user: "${data.username}"`);
        } else {
            console.log(`ℹ️ Registration response: ${res.status}`, data);
        }

    } catch (err) {
        console.error('Request failed:', err);
    }

    console.log('\n--- SQL Injection Test Complete ---');
}

testSQLInjection();
