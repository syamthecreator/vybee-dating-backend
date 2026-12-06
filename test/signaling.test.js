import assert from 'node:assert/strict';
import test from 'node:test';
import { io as createClient } from 'socket.io-client';
import { createApp } from '../src/app.js';

async function startTestServer(overrides = {}) {
  const instance = createApp({
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-secret',
    callRingTimeoutMs: 500,
    ...overrides,
  });

  await new Promise((resolve) => {
    instance.httpServer.listen(0, '127.0.0.1', resolve);
  });

  const address = instance.httpServer.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return { instance, baseUrl };
}

async function registerUser(baseUrl, username, displayName, password = 'password123') {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, displayName, password }),
  });
  const body = await res.json();
  return { status: res.status, body };
}

function connectSocket(baseUrl, token) {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

test('auth, users list, and full WhatsApp-style call lifecycle', async () => {
  const { instance, baseUrl } = await startTestServer();

  try {
    const aliceReg = await registerUser(baseUrl, 'alice', 'Alice');
    assert.equal(aliceReg.status, 201);
    const bobReg = await registerUser(baseUrl, 'bob', 'Bob');
    assert.equal(bobReg.status, 201);

    const aliceSocket = await connectSocket(baseUrl, aliceReg.body.token);
    const bobSocket = await connectSocket(baseUrl, bobReg.body.token);

    // Verify users endpoint shows Bob as online for Alice
    const usersRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${aliceReg.body.token}` },
    });
    assert.equal(usersRes.status, 200);
    const usersJson = await usersRes.json();
    assert.equal(usersJson.users.length, 1);
    assert.equal(usersJson.users[0].username, 'bob');
    assert.equal(usersJson.users[0].online, true);

    // Alice initiates call to Bob
    const incomingPromise = new Promise((resolve) => {
      bobSocket.once('call:incoming', resolve);
    });

    const initiateAck = await new Promise((resolve) => {
      aliceSocket.emit('call:initiate', { calleeId: bobReg.body.user.id }, resolve);
    });
    assert.equal(initiateAck.ok, true);
    assert.equal(initiateAck.callType, 'video');
    assert.ok(initiateAck.callId);

    const incoming = await incomingPromise;
    assert.equal(incoming.callId, initiateAck.callId);
    assert.equal(incoming.callType, 'video');
    assert.equal(incoming.caller.username, 'alice');

    // Bob accepts call
    const acceptedPromise = new Promise((resolve) => {
      aliceSocket.once('call:accepted', resolve);
    });
    const acceptAck = await new Promise((resolve) => {
      bobSocket.emit('call:accept', { callId: incoming.callId }, resolve);
    });
    assert.equal(acceptAck.ok, true);
    const accepted = await acceptedPromise;
    assert.equal(accepted.callId, incoming.callId);

    // WebRTC offer/answer/ICE relay
    const offerPromise = new Promise((resolve) => bobSocket.once('webrtc:offer', resolve));
    aliceSocket.emit('webrtc:offer', {
      callId: incoming.callId,
      sdp: { type: 'offer', sdp: 'v=0-test-offer' },
    });
    const relayedOffer = await offerPromise;
    assert.equal(relayedOffer.sdp.sdp, 'v=0-test-offer');

    const answerPromise = new Promise((resolve) => aliceSocket.once('webrtc:answer', resolve));
    bobSocket.emit('webrtc:answer', {
      callId: incoming.callId,
      sdp: { type: 'answer', sdp: 'v=0-test-answer' },
    });
    const relayedAnswer = await answerPromise;
    assert.equal(relayedAnswer.sdp.sdp, 'v=0-test-answer');

    // Alice ends call
    const endedPromise = new Promise((resolve) => bobSocket.once('call:ended', resolve));
    const endAck = await new Promise((resolve) => {
      aliceSocket.emit('call:end', { callId: incoming.callId }, resolve);
    });
    assert.equal(endAck.ok, true);
    const ended = await endedPromise;
    assert.equal(ended.callId, incoming.callId);

    // Verify call history recorded
    const callsRes = await fetch(`${baseUrl}/api/calls`, {
      headers: { Authorization: `Bearer ${aliceReg.body.token}` },
    });
    const callsJson = await callsRes.json();
    assert.equal(callsJson.calls.length, 1);
    assert.equal(callsJson.calls[0].status, 'ended');
    assert.equal(callsJson.calls[0].call_type, 'video');

    aliceSocket.disconnect();
    bobSocket.disconnect();
  } finally {
    await instance.close();
  }
});

test('ring timeout marks call as missed', async () => {
  const { instance, baseUrl } = await startTestServer({ callRingTimeoutMs: 120 });

  try {
    const aliceReg = await registerUser(baseUrl, 'alice2', 'Alice Two');
    const bobReg = await registerUser(baseUrl, 'bob2', 'Bob Two');
    const aliceSocket = await connectSocket(baseUrl, aliceReg.body.token);
    const bobSocket = await connectSocket(baseUrl, bobReg.body.token);

    const missedAlice = new Promise((resolve) => aliceSocket.once('call:missed', resolve));
    const missedBob = new Promise((resolve) => bobSocket.once('call:missed', resolve));

    const ack = await new Promise((resolve) => {
      aliceSocket.emit('call:initiate', { calleeId: bobReg.body.user.id }, resolve);
    });
    assert.equal(ack.ok, true);

    const [m1, m2] = await Promise.all([missedAlice, missedBob]);
    assert.equal(m1.callId, ack.callId);
    assert.equal(m2.callId, ack.callId);

    aliceSocket.disconnect();
    bobSocket.disconnect();
  } finally {
    await instance.close();
  }
});

test('root info, 404 JSON, and invalid JSON handling', async () => {
  const { instance, baseUrl } = await startTestServer();

  try {
    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200);
    const rootJson = await rootRes.json();
    assert.equal(rootJson.status, 'ok');
    assert.equal(rootJson.health, '/api/health');

    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    const notFoundJson = await notFoundRes.json();
    assert.equal(notFoundJson.error, 'Endpoint not found');

    const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);
    const badJson = await badJsonRes.json();
    assert.equal(badJson.error, 'Invalid JSON body');
  } finally {
    await instance.close();
  }
});

test('audio call initiation, acceptance, history, and callType validation', async () => {
  const { instance, baseUrl } = await startTestServer();

  try {
    const aliceReg = await registerUser(baseUrl, 'alice3', 'Alice Three');
    const bobReg = await registerUser(baseUrl, 'bob3', 'Bob Three');
    const aliceSocket = await connectSocket(baseUrl, aliceReg.body.token);
    const bobSocket = await connectSocket(baseUrl, bobReg.body.token);

    // Invalid callType is rejected
    const invalidAck = await new Promise((resolve) => {
      aliceSocket.emit('call:initiate', { calleeId: bobReg.body.user.id, callType: 'screen' }, resolve);
    });
    assert.equal(invalidAck.ok, false);

    // Audio call succeeds
    const incomingPromise = new Promise((resolve) => {
      bobSocket.once('call:incoming', resolve);
    });
    const initiateAck = await new Promise((resolve) => {
      aliceSocket.emit('call:initiate', { calleeId: bobReg.body.user.id, callType: 'audio' }, resolve);
    });
    assert.equal(initiateAck.ok, true);
    assert.equal(initiateAck.callType, 'audio');

    const incoming = await incomingPromise;
    assert.equal(incoming.callType, 'audio');

    const acceptedPromise = new Promise((resolve) => {
      aliceSocket.once('call:accepted', resolve);
    });
    const acceptAck = await new Promise((resolve) => {
      bobSocket.emit('call:accept', { callId: incoming.callId }, resolve);
    });
    assert.equal(acceptAck.ok, true);
    assert.equal(acceptAck.callType, 'audio');

    const accepted = await acceptedPromise;
    assert.equal(accepted.callType, 'audio');

    const endAck = await new Promise((resolve) => {
      aliceSocket.emit('call:end', { callId: incoming.callId }, resolve);
    });
    assert.equal(endAck.ok, true);

    const callsRes = await fetch(`${baseUrl}/api/calls`, {
      headers: { Authorization: `Bearer ${aliceReg.body.token}` },
    });
    const callsJson = await callsRes.json();
    assert.equal(callsJson.calls.length, 1);
    assert.equal(callsJson.calls[0].call_type, 'audio');
    assert.equal(callsJson.calls[0].status, 'ended');

    aliceSocket.disconnect();
    bobSocket.disconnect();
  } finally {
    await instance.close();
  }
});
