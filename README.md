# Magma Chat 🌋

A secure, real-time messaging application featuring **End-to-End Encryption (E2EE)**, **JWT Authentication**, and a premium "Magma" UI theme.

![License](https://img.shields.io/badge/License-ISC-orange)
![Node](https://img.shields.io/badge/Node-v18%2B-green)
![SQLite](https://img.shields.io/badge/SQLite-3-blue)

![ChatApp](images/image.png)
![ChatApp](images/chat.png)

## ✨ Key Features

### 🔒 Security & Privacy
- **End-to-End Encryption (E2EE)**: Private 1-on-1 messages are encrypted on the client-side using **Web Crypto API**.
  - **RSA-OAEP** for secure key exchange.
  - **AES-GCM** for message encryption.
  - The server *never* sees the plaintext of private messages.
- **Ephemeral Messaging**: Private messages are **not stored** in the database. They exist only in RAM and are lost upon server restart or browser refresh (by design, for maximum privacy).
- **Secure Authentication**:
  - **JWT (JSON Web Tokens)** for session persistence across refreshes.
  - **Bcrypt** for secure password hashing.
  - **Ephemeral Keys**: New encryption keys are generated *every valid session*, ensuring forward secrecy.

### 💬 Messaging Experience
- **Real-time Communication**: Powered by **Socket.IO** for instant delivery.
- **Group Rooms**: Persistent public channels (stored in **SQLite**).
- **Typing Indicators**: Real-time "User is typing..." feedback.
- **Read Receipts**: Know when your message has been seen.
- **Optimistic UI**: Messages appear instantly for the sender.

### 🎨 Premium UI/UX
- **Magma Theme**: Dark mode aesthetic with vibrant orange/red gradients and glassmorphism.
- **Responsive Design**: Fully functional on desktop and mobile.
- **Smooth Animations**: Transitions for login, messages, and interactions.

---

## 🚀 Getting Started

### Prerequisites
- Node.js (v14+)
- npm

### Installation

1.  **Clone the repository**
    ```bash
    git clone https://github.com/yourusername/magma-chat.git
    cd magma-chat
    ```

2.  **Install dependencies**
    ```bash
    npm install
    ```

3.  **Start the server**
    ```bash
    npm start
    ```
    The server will start on `http://localhost:3000`.

### Database
The application uses **SQLite** (`chat.db`) to store:
- User accounts (username, password hash, public key).
- Public Room details.
- Public Room messages.

*Note: `chat.db` is automatically created on first run.*

---

## 📖 Usage Guide

### 1. Registration & Login
- **Register**: choose a username and password. A secure RSA key pair is generated locally.
- **Login**: Authenticates with the server and exchanges your public key. A JWT is stored in `localStorage` to keep you logged in.

### 2. Private Chat (E2EE)
- Click on any user in the **Users** tab.
- Type a message. It is encrypted *before* leaving your browser.
- **Note**: Since keys are ephemeral and messages are not stored, you cannot see history from before you logged in this time.

### 3. Public Rooms
- Join channels like `#General` or create your own.
- History for public rooms IS saved to the database and will load when you join.

---

## 🏗️ Architecture

### Tech Stack
- **Frontend**: Vanilla JS, CSS3, HTML5, Web Crypto API.
- **Backend**: Node.js, Express, Socket.IO.
- **Database**: SQLite3.

### Security Model
1.  **Client A** wants to message **Client B**.
2.  **Client A** fetches **Client B's** Public Key from the server.
3.  **Client A** generates a random AES-256 key.
4.  **Client A** encrypts the message with AES-256.
5.  **Client A** encrypts the AES key with **Client B's** Public Key (RSA).
6.  **Server** relays the encrypted blob.
7.  **Client B** decrypts the AES key with their Private Key, then decrypts the message.

---

## 🤝 Contributing
Pull requests are welcome! Please ensure any security changes are thoroughly tested.

## 📄 License
ISC
