const http = require("http");
const { Server } = require("socket.io");

const FRONTEND_ORIGINS = ["http://127.0.0.1:5500"];

const httpServer = http.createServer();

const io = new Server(httpServer, {
  cors: {
    origin: FRONTEND_ORIGINS,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

const usersBySocket = new Map();
const socketsByRoom = new Map();
const socketsByUser = new Map();

function getRoomUsers(room) {
  const set = socketsByRoom.get(room);
  if (!set) return [];
  return [...set].map((id) => usersBySocket.get(id)?.username).filter(Boolean);
}

io.on("connection", (socket) => {
  console.log("Socket connected:", socket.id);

  // Client should emit: join { username, room }
  socket.on("join", ({ username, room }) => {
    console.log("Joined!");
    const cleanName = String(username || "")
      .trim()
      .slice(0, 24);
    const cleanRoom =
      String(room || "lobby")
        .trim()
        .slice(0, 24) || "lobby";
    if (!cleanName) {
      socket.emit("system", "Username required.");
      return;
    }

    usersBySocket.set(socket.id, { username: cleanName, room: cleanRoom });

    if (!socketsByRoom.has(cleanRoom)) socketsByRoom.set(cleanRoom, new Set());
    socketsByRoom.get(cleanRoom).add(socket.id);
    socket.join(cleanRoom);

    if (!socketsByUser.has(cleanName)) socketsByUser.set(cleanName, new Set());
    socketsByUser.get(cleanName).add(socket.id);

    socket.emit("system", `Welcome ${cleanName}! You joined #${cleanRoom}`);
    socket.to(cleanRoom).emit("system", `${cleanName} joined the room`);
    io.to(cleanRoom).emit("users", getRoomUsers(cleanRoom));
    emitRoster();
  });

  socket.emit("self", { userId: socket.id });

  // Room message
  socket.on("chat:message", (text) => {
    const meta = usersBySocket.get(socket.id);
    if (!meta) return;
    const msg = String(text ?? "").slice(0, 2000);
    console.log(msg);
    if (!msg) return;
    io.to(meta.room).emit("chat:message", {
      id: crypto.randomUUID(),
      from: meta.username,
      userId: socket.id,
      text: msg,
      ts: Date.now(),
    });
  });

  // Room typing indicator
  socket.on("typing", (isTyping) => {
    const meta = usersBySocket.get(socket.id);
    if (!meta) return;
    socket
      .to(meta.room)
      .emit("typing", { from: meta.username, isTyping: isTyping });
  });

  socket.on("dm", ({ to, text }) => {
    const meta = usersBySocket.get(socket.id);
    if (!meta) return;

    const fromUser = meta.username;
    const toUser = String(to || "")
      .trim()
      .slice(0, 24);
    const msg = String(text ?? "").slice(0, 2000);
    if (!toUser || !msg) return;

    const payload = { from: fromUser, to: toUser, text: msg, ts: Date.now() };

    const recipientSet = socketsByUser.get(toUser);
    if (recipientSet && recipientSet.size > 0) {
      for (const sid of recipientSet) io.to(sid).emit("dm", payload);
    } else {
      io.to(socket.id).emit("dm:status", { to: toUser, status: "offline" });
    }

    // echo to sender (so they see the message in their DM thread)
    io.to(socket.id).emit("dm", payload);
  });

  socket.on("switch-room", (nextRoom) => {
    const meta = usersBySocket.get(socket.id);
    if (!meta) return;
    const prevRoom = meta.room;
    const cleanNext = String(nextRoom || "")
      .trim()
      .slice(0, 24);
    if (!cleanNext || cleanNext === prevRoom) return;

    socket.leave(prevRoom);
    socketsByRoom.get(prevRoom)?.delete(socket.id);
    io.to(prevRoom).emit("system", `${meta.username} left the room`);
    io.to(prevRoom).emit("users", getRoomUsers(prevRoom));

    meta.room = cleanNext;
    if (!socketsByRoom.has(cleanNext)) socketsByRoom.set(cleanNext, new Set());
    socketsByRoom.get(cleanNext).add(socket.id);
    socket.join(cleanNext);

    socket.emit("system", `You switched to #${cleanNext}`);
    socket.to(cleanNext).emit("system", `${meta.username} joined the room`);
    io.to(cleanNext).emit("users", getRoomUsers(cleanNext));
  });

  socket.on("disconnect", () => {
    const meta = usersBySocket.get(socket.id);
    if (!meta) return;
    const { username, room } = meta;

    usersBySocket.delete(socket.id);
    socketsByRoom.get(room)?.delete(socket.id);

    const set = socketsByUser.get(username);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) socketsByUser.delete(username);
    }

    socket.to(room).emit("system", `${username} left the room`);
    io.to(room).emit("users", getRoomUsers(room));
    emitRoster();
    console.log(" disconnected:", socket.id);
  });

  function emitRoster() {
    io.emit("roster", [...socketsByUser.keys()].sort());
  }
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(` Socket server on http://localhost:${PORT}`);
});
