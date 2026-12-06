# Vybee Dating Backend — API & Signaling Reference

Base URL (production): `https://vybee-dating-backend.onrender.com`  
Base URL (local): `http://localhost:3000`  
API Prefix: `/api`  
Socket.IO URL (production): `https://vybee-dating-backend.onrender.com`  
Socket.IO URL (local): `http://localhost:3000`

All REST responses are JSON. Protected endpoints require a JWT in the `Authorization` header:

```http
Authorization: Bearer <token>
```

---

## REST API Endpoints

### 1. Service Info
- **Method & Path:** `GET /`
- **Auth:** None
- **Response (`200 OK`):**
```json
{
  "name": "vybee-dating-backend",
  "status": "ok",
  "health": "/api/health"
}
```

---

### 2. Health Check
- **Method & Path:** `GET /api/health`
- **Auth:** None
- **Response (`200 OK`):**
```json
{
  "status": "ok",
  "timestamp": "2026-12-06T14:30:00.000Z"
}
```

---

### 3. Register User
- **Method & Path:** `POST /api/auth/register`
- **Auth:** None
- **Request Body:**
```json
{
  "username": "alice",
  "displayName": "Alice",
  "password": "password123"
}
```
  - `username`: required, 3–24 chars (`a-z`, `A-Z`, `0-9`, `_`), normalized to lowercase.
  - `displayName`: optional (defaults to `username`), 1–40 chars.
  - `password`: required, minimum 4 chars.
- **Response (`201 Created`):**
```json
{
  "token": "<jwt-token>",
  "user": {
    "id": "uuid",
    "username": "alice",
    "display_name": "Alice",
    "created_at": "2026-12-06T14:30:00.000Z",
    "last_seen_at": "2026-12-06T14:30:00.000Z"
  }
}
```
- **Errors:**
  - `400 Bad Request` — invalid username, displayName, or password
  - `409 Conflict` — username is already taken

---

### 4. Login
- **Method & Path:** `POST /api/auth/login`
- **Auth:** None
- **Request Body:**
```json
{
  "username": "alice",
  "password": "password123"
}
```
- **Response (`200 OK`):**
```json
{
  "token": "<jwt-token>",
  "user": {
    "id": "uuid",
    "username": "alice",
    "display_name": "Alice",
    "created_at": "2026-12-06T14:30:00.000Z",
    "last_seen_at": "2026-12-06T14:35:00.000Z"
  }
}
```
- **Errors:**
  - `401 Unauthorized` — invalid username or password

---

### 5. Current Authenticated User
- **Method & Path:** `GET /api/auth/me`
- **Auth:** Bearer token required
- **Response (`200 OK`):**
```json
{
  "user": {
    "id": "uuid",
    "username": "alice",
    "display_name": "Alice",
    "created_at": "2026-12-06T14:30:00.000Z",
    "last_seen_at": "2026-12-06T14:35:00.000Z"
  }
}
```
- **Errors:**
  - `401 Unauthorized` — missing, invalid, or expired token

---

### 6. List Users (with Online / In-Call Presence)
Returns all users except the currently authenticated user, sorted by `display_name` ascending.

- **Method & Path:** `GET /api/users`
- **Auth:** Bearer token required
- **Response (`200 OK`):**
```json
{
  "users": [
    {
      "id": "uuid",
      "username": "bob",
      "display_name": "Bob",
      "created_at": "2026-12-06T14:30:00.000Z",
      "last_seen_at": "2026-12-06T14:35:00.000Z",
      "online": true,
      "inCall": false
    }
  ]
}
```

---

### 7. Call History
Returns up to the 50 most recent calls involving the authenticated user.

- **Method & Path:** `GET /api/calls`
- **Auth:** Bearer token required
- **Response (`200 OK`):**
```json
{
  "calls": [
    {
      "id": "call-uuid",
      "caller_id": "caller-uuid",
      "callee_id": "callee-uuid",
      "call_type": "video",
      "status": "ended",
      "started_at": "2026-12-06T14:36:00.000Z",
      "answered_at": "2026-12-06T14:36:03.000Z",
      "ended_at": "2026-12-06T14:40:00.000Z",
      "caller_username": "alice",
      "caller_display_name": "Alice",
      "callee_username": "bob",
      "callee_display_name": "Bob"
    }
  ]
}
```
  - Possible `call_type` values: `video`, `audio`.
  - Possible `status` values: `ringing`, `active`, `ended`, `rejected`, `cancelled`, `missed`.

---

### 8. ICE Servers (STUN / TURN)
- **Method & Path:** `GET /api/ice-servers`
- **Auth:** Bearer token required
- **Response (`200 OK`):**
```json
{
  "iceServers": [
    {
      "urls": [
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302"
      ]
    }
  ]
}
```

---

### Standard Error Responses
- `400 Bad Request` — validation error or malformed JSON (`{ "error": "Invalid JSON body" }`)
- `401 Unauthorized` — missing/invalid JWT (`{ "error": "Authentication required" }`)
- `404 Not Found` — unknown `/api/*` route (`{ "error": "Endpoint not found" }`)
- `500 Internal Server Error` — unexpected server error

---

## Socket.IO Real-Time Signaling

Connect with a valid JWT token from `/api/auth/register` or `/api/auth/login`:

```js
import { io } from 'socket.io-client';

const socket = io('https://vybee-dating-backend.onrender.com', {
  auth: { token },
  transports: ['websocket'],
});
```
*(Alternatively, pass `Authorization: Bearer <token>` in connection headers.)*

### Presence Events

#### `presence:update` (Server → All Clients)
Emitted when a user connects, disconnects, starts a call, or ends a call.
```json
{
  "userId": "uuid",
  "online": true,
  "inCall": false
}
```

---

### Call Lifecycle Events

#### 1. `call:initiate` (Caller → Server, with Ack)
- **Emit payload:**
```json
{ "calleeId": "target-user-uuid", "callType": "audio" }
```
  - `callType`: optional, `"video"` or `"audio"` (defaults to `"video"`).
- **Ack (success):**
```json
{
  "ok": true,
  "callId": "call-uuid",
  "callType": "audio",
  "iceServers": [...]
}
```
- **Ack (error):**
```json
{ "ok": false, "error": "User is offline", "code": "OFFLINE" }
```
  - Error codes: `OFFLINE`, `BUSY` (or `ok: false` for invalid callee / caller already in call).
- **Side effect:** Server emits `call:incoming` to callee. If unanswered after `CALL_RING_TIMEOUT_MS` (default `35000` ms), server emits `call:missed` to both users.

#### 2. `call:incoming` (Server → Callee)
```json
{
  "callId": "call-uuid",
  "callType": "audio",
  "caller": {
    "id": "caller-uuid",
    "username": "alice",
    "displayName": "Alice"
  },
  "iceServers": [...]
}
```

#### 3. `call:accept` (Callee → Server, with Ack)
- **Emit payload:** `{ "callId": "call-uuid" }`
- **Ack:** `{ "ok": true, "callId": "call-uuid", "callType": "audio" }`
- **Side effect:** Server emits `call:accepted` to caller:
```json
{ "callId": "call-uuid", "calleeId": "callee-uuid", "callType": "audio" }
```

#### 4. `call:reject` (Callee → Server, with Ack)
- **Emit payload:** `{ "callId": "call-uuid", "reason": "declined" }` (`reason` optional)
- **Ack:** `{ "ok": true }`
- **Side effect:** Server emits `call:rejected` to caller:
```json
{ "callId": "call-uuid", "reason": "declined" }
```

#### 5. `call:cancel` (Caller → Server, with Ack)
- **Emit payload:** `{ "callId": "call-uuid" }`
- **Ack:** `{ "ok": true }`
- **Side effect:** Server emits `call:cancelled` to callee:
```json
{ "callId": "call-uuid" }
```

#### 6. `call:end` (Caller or Callee → Server, with Ack)
- **Emit payload:** `{ "callId": "call-uuid" }`
- **Ack:** `{ "ok": true }`
- **Side effect:** Server emits `call:ended` to the peer:
```json
{ "callId": "call-uuid", "endedBy": "user-uuid" }
```
*(If a user disconnects mid-call, the server automatically emits `call:ended` with `"reason": "disconnected"` to the peer.)*

#### 7. `call:missed` (Server → Caller & Callee)
Emitted when a ringing call times out.
- To caller: `{ "callId": "call-uuid", "calleeId": "callee-uuid", "callType": "video" }`
- To callee: `{ "callId": "call-uuid", "callerId": "caller-uuid", "callType": "video" }`

---

### WebRTC Relay Events

#### `webrtc:offer` (Peer → Server → Other Peer)
- **Emit:** `{ "callId": "call-uuid", "sdp": { "type": "offer", "sdp": "..." } }`
- **Received:** `{ "callId": "call-uuid", "sdp": { ... }, "fromUserId": "sender-uuid" }`

#### `webrtc:answer` (Peer → Server → Other Peer)
- **Emit:** `{ "callId": "call-uuid", "sdp": { "type": "answer", "sdp": "..." } }`
- **Received:** `{ "callId": "call-uuid", "sdp": { ... }, "fromUserId": "sender-uuid" }`

#### `webrtc:ice-candidate` (Peer → Server → Other Peer)
- **Emit:** `{ "callId": "call-uuid", "candidate": { ... } }`
- **Received:** `{ "callId": "call-uuid", "candidate": { ... }, "fromUserId": "sender-uuid" }`

---

## Quick Integration Flow for Another App

1. **Authenticate:** Call `POST /api/auth/register` or `POST /api/auth/login` to get `{ token, user }`.
2. **Connect Socket:** Connect to Socket.IO with `auth: { token }`.
3. **Load Contacts & History:** Fetch `GET /api/users` and `GET /api/calls` with `Authorization: Bearer <token>`.
4. **Start Call:** Emit `call:initiate` with `{ calleeId, callType }` (`callType`: `"audio"` or `"video"`, defaults to `"video"`); use returned `iceServers` to create `RTCPeerConnection` (request audio-only media for `"audio"` calls, audio+video for `"video"` calls).
5. **Answer Call:** On `call:incoming`, prompt user and emit `call:accept` (or `call:reject`).
6. **Negotiate WebRTC:** Exchange `webrtc:offer`, `webrtc:answer`, and `webrtc:ice-candidate` for the active `callId`.
7. **Hang Up:** Emit `call:end` with `{ callId }` and close the `RTCPeerConnection`.
