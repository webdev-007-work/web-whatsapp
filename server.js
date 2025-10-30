import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import { v4 as uuidv4 } from "uuid";
import qrcode from "qrcode";
import { useMultiFileAuthState, default as makeWASocket } from "@whiskeysockets/baileys";
import path from "path";
import fs from "fs";

// Simple message schema
mongoose.connect('mongodb://localhost:27017/whatsapp-qr-multi');
const messageSchema = new mongoose.Schema({
  sessionId: String, // user's session
  sender: String,
  receiver: String,
  timestamp: Date,
  message: Object
});
const Message = mongoose.model('Message', messageSchema);

// Store active sock per session in memory
const sessions = {};

const app = express();
app.use(cors());
app.use(express.json());

// Generates a new sessionId for each user/browser
app.get('/session', (req, res) => {
  let sessionId = uuidv4();
  res.send({ sessionId });
});

// Serve QR code for a session
app.get('/qr/:sessionId', async (req, res) => {
  const { sessionId } = req.params;
  // Only create a WhatsApp instance if not already created
  if (!sessions[sessionId]) {
    const sessionDir = path.join("auth_info", sessionId);
    if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
    const sock = makeWASocket({ auth: state });
    sessions[sessionId] = sock;

    sock.ev.on('creds.update', saveCreds);

    // On receiving QR code
    sock.ev.on('connection.update', async ({ qr, connection }) => {
      if (qr) {
        const qrImg = await qrcode.toDataURL(qr);
        // We store the latest QR on disk for polling
        fs.writeFileSync(path.join(sessionDir, 'latestQR.txt'), qrImg);
      }
      if (connection === 'open') {
        // Clean up QR file after done, or keep for reference
        if (fs.existsSync(path.join(sessionDir, 'latestQR.txt'))) {
          fs.unlinkSync(path.join(sessionDir, 'latestQR.txt'));
        }
      }
    });

    // Save chat history (upsert all messages for user)
    sock.ev.on('messages.upsert', async (m) => {
      for (let msg of m.messages) {
        await Message.create({
          sessionId,
          sender: msg.key.remoteJid,
          receiver: sock.user.id,
          timestamp: new Date(),
          message: msg
        });
      }
    });
  }

  // Always serve latest QR (if not scanned yet)
  const qrPath = path.join("auth_info", sessionId, 'latestQR.txt');
  if (fs.existsSync(qrPath)) {
    const qrImg = fs.readFileSync(qrPath).toString();
    res.send({ qr: qrImg });
  } else {
    res.send({ qr: null });
  }
});

// Get all chats for logged-in user
app.get('/chats/:sessionId', async (req, res) => {
  const { sessionId } = req.params;
  const messages = await Message.find({ sessionId }).sort({ timestamp: 1 });
  res.send(messages);
});

// Send plain text message from frontend
app.post('/send/:sessionId', async (req, res) => {
  const { text, toJid } = req.body;
  const { sessionId } = req.params;
  const sock = sessions[sessionId];
  if (!sock) return res.status(400).send({ error: "Not connected" });

  await sock.sendMessage(toJid, { text });
  await Message.create({
    sessionId,
    sender: sock.user.id,
    receiver: toJid,
    timestamp: new Date(),
    message: { conversation: text }
  });
  res.send({ status: "sent" });
});

app.listen(3001, () => console.log("Server running on 3001 with QR multiuser!"));
