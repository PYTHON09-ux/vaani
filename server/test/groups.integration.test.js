import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, emit, uid, wait, quiet } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, sock = {};

before(async () => { if (skip) return; T = await boot('groups'); U = T.users; });
after(async () => { if (!skip) await T.close(); });

const send = (s, conversationId, extra = {}) => emit(s, 'message:send', { conversationId, clientId: uid(), ...extra });
let gid;

test('group creation: owner role, system messages, listed for every member', { skip }, async () => {
  const r = await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Pune Trekkers', memberIds: [U.bob.id, U.carol.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const c = r.json.data.conversation;
  gid = c.id;
  assert.equal(c.type, 'group');
  assert.equal(c.group.myRole, 'owner');
  assert.equal(c.group.memberCount, 3);
  for (const who of ['bob', 'carol']) {
    const list = (await T.api('/conversations', U[who].cookie)).json.data.conversations;
    assert.equal(list.find((x) => x.id === gid).group.myRole, 'member');
  }
  const hist = (await T.api(`/conversations/${gid}/messages`, U.bob.cookie)).json.data.messages;
  assert.deepEqual(hist.map((m) => m.system?.kind), ['group_created', 'members_added']);
  assert.equal((await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'x', memberIds: [] } })).status, 400);
  assert.equal((await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'x', memberIds: ['a'.repeat(24)] } })).status, 400, 'unknown users rejected');
  const details = (await T.api(`/conversations/${gid}`, U.bob.cookie)).json.data;
  assert.deepEqual(details.members.map((m) => m.role), ['owner', 'member', 'member']);
  assert.ok(!JSON.stringify(details).includes('example.com'), 'no emails in member lists');
});

test('permissions are enforced on the server: members vs admins vs owner', { skip }, async () => {
  const p = (who, path, method, body) => T.api(path, U[who].cookie, { method, body });
  assert.equal((await p('bob', `/groups/${gid}`, 'PATCH', { name: 'Hacked' })).status, 403, 'member cannot rename');
  assert.equal((await p('bob', `/groups/${gid}/members`, 'POST', { userIds: [U.dave.id] })).status, 403, 'member cannot add');
  assert.equal((await p('bob', `/groups/${gid}`, 'PATCH', { settings: { announcementOnly: true } })).status, 403, 'member cannot change settings');
  assert.equal((await p('bob', `/groups/${gid}/invites`, 'POST', {})).status, 403, 'member cannot create invites');
  assert.equal((await p('bob', `/groups/${gid}/members/${U.carol.id}/role`, 'PUT', { role: 'admin' })).status, 403, 'member cannot promote');
  assert.equal((await p('eve', `/groups/${gid}/members`, 'POST', { userIds: [U.dave.id] })).status, 404, 'outsider cannot even see the group');
  assert.equal((await p('carol', `/groups/${gid}/members/${U.bob.id}`, 'DELETE')).status, 403, 'member cannot remove');

  assert.equal((await p('alice', `/groups/${gid}/members/${U.bob.id}/role`, 'PUT', { role: 'admin' })).status, 200);
  assert.equal((await p('bob', `/groups/${gid}`, 'PATCH', { name: 'Pune Trekkers 2' })).status, 200, 'admin can rename');
  assert.equal((await p('bob', `/groups/${gid}/members`, 'POST', { userIds: [U.dave.id] })).status, 200, 'admin can add');
  assert.equal((await p('bob', `/groups/${gid}/members/${U.alice.id}`, 'DELETE')).status, 403, 'admin cannot remove the owner');
  assert.equal((await p('bob', `/groups/${gid}/members/${U.alice.id}/role`, 'PUT', { role: 'member' })).status, 403, 'nobody changes the owner');
  assert.equal((await p('alice', `/groups/${gid}/members/${U.alice.id}/role`, 'PUT', { role: 'admin' })).status, 403);
  // admin may promote a member but only the owner may demote an admin
  assert.equal((await p('bob', `/groups/${gid}/members/${U.carol.id}/role`, 'PUT', { role: 'admin' })).status, 200);
  assert.equal((await p('carol', `/groups/${gid}/members/${U.bob.id}/role`, 'PUT', { role: 'member' })).status, 403);
  assert.equal((await p('alice', `/groups/${gid}/members/${U.carol.id}/role`, 'PUT', { role: 'member' })).status, 200);
  // admin removes a plain member; admin cannot remove another admin
  assert.equal((await p('bob', `/groups/${gid}/members/${U.dave.id}`, 'DELETE')).status, 200);
  assert.equal((await p('alice', `/groups/${gid}/members/${U.carol.id}/role`, 'PUT', { role: 'admin' })).status, 200);
  assert.equal((await p('carol', `/groups/${gid}/members/${U.bob.id}`, 'DELETE')).status, 403);
  assert.equal((await p('alice', `/groups/${gid}/members/${U.carol.id}/role`, 'PUT', { role: 'member' })).status, 200);

  // "members can add" setting is honoured
  assert.equal((await p('alice', `/groups/${gid}`, 'PATCH', { settings: { membersCanAddMembers: true } })).status, 200);
  assert.equal((await p('carol', `/groups/${gid}/members`, 'POST', { userIds: [U.dave.id] })).status, 200);
  assert.equal((await p('alice', `/groups/${gid}/members/${U.dave.id}`, 'DELETE')).status, 200);
});

test('group messaging: delivered/read only when EVERY recipient has it; announcement mode', { skip }, async () => {
  sock.a = await T.open(U.alice.cookie); sock.b = await T.open(U.bob.cookie); sock.c = await T.open(U.carol.cookie);
  const incoming = Promise.all([wait(sock.b, 'message:new'), wait(sock.c, 'message:new')]);
  const ack = await send(sock.a, gid, { text: 'Trek on Sunday?' });
  assert.ok(ack.ok, JSON.stringify(ack));
  await incoming;
  const m = ack.data.message;
  assert.equal(m.status, 'delivered', 'both recipients are online');

  const first = wait(sock.a, 'message:read', 3000, (e) => e.readerId === U.bob.id);
  await emit(sock.b, 'message:read', { conversationId: gid, upToMessageId: m.id });
  assert.equal((await first).statuses.find((s) => s.id === m.id).status, 'delivered', 'one of two readers is not "read"');
  const second = wait(sock.a, 'message:read', 3000, (e) => e.readerId === U.carol.id);
  await emit(sock.c, 'message:read', { conversationId: gid, upToMessageId: m.id });
  assert.equal((await second).statuses.find((s) => s.id === m.id).status, 'read');

  // announcement-only: members blocked on the server (not just hidden in the UI)
  await T.api(`/groups/${gid}`, U.alice.cookie, { method: 'PATCH', body: { settings: { announcementOnly: true } } });
  assert.equal((await send(sock.c, gid, { text: 'nope' })).error.code, 'FORBIDDEN');
  assert.ok((await send(sock.a, gid, { text: 'Announcement' })).ok);
  await T.api(`/groups/${gid}`, U.alice.cookie, { method: 'PATCH', body: { settings: { announcementOnly: false } } });
  assert.ok((await send(sock.c, gid, { text: 'ok now' })).ok);
});

test('offline group member: status stays "sent" until they connect', { skip }, async () => {
  const g = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Two', memberIds: [U.dave.id] } })).json.data.conversation;
  const ack = await send(sock.a, g.id, { text: 'hello dave' });
  assert.equal(ack.data.message.status, 'sent');
  const delivered = wait(sock.a, 'message:delivered', 3000, (e) => e.conversationId === g.id);
  sock.d = await T.open(U.dave.cookie);
  assert.equal((await delivered).statuses.find((s) => s.id === ack.data.message.id).status, 'delivered');
  assert.equal((await T.api('/conversations', U.dave.cookie)).json.data.conversations.find((c) => c.id === g.id).unreadCount, 1, 'system messages do not count as unread');
});

test('removed/left members lose all access; ownership transfers when the owner leaves', { skip }, async () => {
  const g = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Temp', memberIds: [U.bob.id, U.carol.id] } })).json.data.conversation;
  const gone = wait(sock.c, 'conversation:removed', 3000, (e) => e.conversationId === g.id);
  assert.equal((await T.api(`/groups/${g.id}/members/${U.carol.id}`, U.alice.cookie, { method: 'DELETE' })).status, 200);
  await gone;
  assert.equal((await T.api(`/conversations/${g.id}/messages`, U.carol.cookie)).status, 404);
  assert.equal((await send(sock.c, g.id, { text: 'still here?' })).error.code, 'NOT_FOUND');
  const leak = quiet(sock.c, 'message:new', 600); // a removed member must not receive later messages
  assert.ok((await send(sock.a, g.id, { text: 'after removal' })).ok);
  await leak;

  const left = await T.api(`/groups/${g.id}/leave`, U.alice.cookie, { method: 'POST' });
  assert.equal(left.json.data.deleted, false);
  const d = (await T.api(`/conversations/${g.id}`, U.bob.cookie)).json.data;
  assert.equal(d.conversation.group.myRole, 'owner', 'sole remaining member inherits ownership');
  assert.equal((await T.api(`/groups/${g.id}/leave`, U.bob.cookie, { method: 'POST' })).json.data.deleted, true, 'last member leaving removes the group');
});

test('invite links: admin-only, previewable, joinable, revocable, expiring', { skip }, async () => {
  const mk = await T.api(`/groups/${gid}/invites`, U.alice.cookie, { method: 'POST', body: { expiresInHours: 24 } });
  assert.equal(mk.status, 201);
  const { token, id } = mk.json.data.invite;
  assert.ok(token.length >= 30);
  const list = (await T.api(`/groups/${gid}/invites`, U.alice.cookie)).json.data.invites;
  assert.ok(!JSON.stringify(list).includes(token), 'raw token is never listed again');
  const prev = (await T.api(`/invites/${token}`, U.eve.cookie)).json.data.invite;
  assert.equal(prev.alreadyMember, false);
  assert.ok(prev.name);
  const j = await T.api(`/invites/${token}/join`, U.eve.cookie, { method: 'POST' });
  assert.equal(j.json.data.joined, true);
  assert.equal((await T.api(`/conversations/${gid}/messages`, U.eve.cookie)).status, 200);
  assert.equal((await T.api(`/invites/${token}/join`, U.eve.cookie, { method: 'POST' })).json.data.joined, false, 'idempotent');
  assert.equal((await T.api(`/groups/${gid}/invites/${id}`, U.alice.cookie, { method: 'DELETE' })).status, 200);
  assert.equal((await T.api(`/invites/${token}`, U.dave.cookie)).status, 404, 'revoked');
  const short = (await T.api(`/groups/${gid}/invites`, U.alice.cookie, { method: 'POST', body: { expiresInHours: 1 } })).json.data.invite;
  const { GroupInvite } = await import('../src/models/GroupInvite.js');
  await GroupInvite.updateOne({ _id: short.id }, { expiresAt: new Date(Date.now() - 1000) });
  assert.equal((await T.api(`/invites/${short.token}/join`, U.dave.cookie, { method: 'POST' })).status, 404, 'expired');
  assert.equal((await T.api(`/invites/${'x'.repeat(40)}`, U.dave.cookie)).status, 404);
});
