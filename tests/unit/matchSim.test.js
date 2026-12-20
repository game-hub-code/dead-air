import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchSim, ABILITY, EXTRACTION_SECONDS } from '../../shared/multiplayer/MatchSim.js';
import { ROLE } from '../../shared/multiplayer/RoomManager.js';
import { GAME_MODE } from '../../shared/multiplayer/protocol.js';
import { MOVEMENT } from '../../shared/constants/movement.js';
import { tileCenter } from '../../client/src/game/world/GridMath.js';

const coop = (seed = 4242, players = [{ id: 'a', role: ROLE.SURVIVOR }, { id: 'b', role: ROLE.SURVIVOR }]) =>
  new MatchSim({ seed, mode: GAME_MODE.COOP, players });

const asymmetric = (seed = 99) =>
  new MatchSim({
    seed,
    mode: GAME_MODE.HUNTER,
    players: [
      { id: 'a', role: ROLE.SURVIVOR },
      { id: 'b', role: ROLE.HUNTER },
    ],
  });

/** Runs the sim for a number of seconds at the server tick rate. */
const run = (sim, seconds, dt = 0.05) => {
  for (let elapsed = 0; elapsed < seconds; elapsed += dt) sim.step(dt);
};

test('a match starts from the server seed with every survivor spawned apart', () => {
  const sim = coop();
  const players = sim.survivors;
  assert.equal(players.length, 2);
  assert.ok(players.every((p) => p.alive));
  const distance = Math.hypot(players[0].x - players[1].x, players[0].y - players[1].y);
  assert.ok(distance > MOVEMENT.playerSize, 'survivors must not spawn inside each other');
  assert.ok(sim.plan.requiredFragments > 0);
});

test('the same seed always builds the same facility', () => {
  const a = coop(777);
  const b = coop(777);
  assert.deepEqual(a.plan.interactables.map((o) => [o.id, o.tile.x, o.tile.y]), b.plan.interactables.map((o) => [o.id, o.tile.x, o.tile.y]));
  const different = coop(778);
  assert.notDeepEqual(
    a.plan.interactables.map((o) => o.tile.x),
    different.plan.interactables.map((o) => o.tile.x)
  );
});

test('movement is capped at the walking speed no matter what the client asks for', () => {
  const sim = coop();
  const player = sim.players.get('a');
  const start = { x: player.x, y: player.y };
  // A client that claims a huge vector still only gets full deflection.
  sim.setIntent('a', { moveX: 50, moveY: 0, sprint: false });
  run(sim, 1);
  const travelled = Math.hypot(player.x - start.x, player.y - start.y);
  assert.ok(travelled <= MOVEMENT.baseSpeed * 1.02, `travelled ${travelled}px in one second`);
});

test('sprinting is faster than walking and drains stamina', () => {
  const walk = coop();
  const runSim = coop();
  const walkStart = walk.players.get('a').x;
  const runStart = runSim.players.get('a').x;
  walk.setIntent('a', { moveX: 1, moveY: 0, sprint: false });
  runSim.setIntent('a', { moveX: 1, moveY: 0, sprint: true });
  run(walk, 0.5);
  run(runSim, 0.5);
  assert.ok(runSim.players.get('a').x - runStart > walk.players.get('a').x - walkStart, 'sprinting must cover more ground');
  assert.ok(runSim.players.get('a').stamina < MOVEMENT.staminaMax, 'sprinting must cost stamina');
  assert.equal(walk.players.get('a').stamina, MOVEMENT.staminaMax, 'walking costs nothing');
});

test('a player cannot sprint with no stamina left', () => {
  const sim = coop();
  const player = sim.players.get('a');
  player.stamina = 0;
  sim.setIntent('a', { moveX: 1, moveY: 0, sprint: true });
  sim.step(0.05);
  assert.equal(player.sprinting, false);
});

test('walls stop movement instead of letting a player pass through them', () => {
  const sim = coop();
  const player = sim.players.get('a');
  // Aim at the map edge: the grid is walled all the way round.
  sim.setIntent('a', { moveX: -1, moveY: 0, sprint: true });
  run(sim, 6);
  assert.ok(sim.walkable(player.x, player.y), 'the player must still be on a floor tile');
  assert.ok(player.x > 0 && player.y > 0);
});

test('a fragment can only be collected once, by a player in range', () => {
  const sim = coop();
  const fragment = sim.plan.interactables.find((o) => o.type === 'fragment');
  const player = sim.players.get('a');

  const far = sim.interact('a', fragment.id);
  assert.equal(far.ok, false);
  assert.equal(far.reason, 'out-of-range');

  player.x = fragment.pixel.x;
  player.y = fragment.pixel.y;
  const first = sim.interact('a', fragment.id);
  assert.equal(first.ok, true);
  // The same player spamming the button cannot collect it twice.
  const second = sim.interact('a', fragment.id);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'already-collected');
  // Nor can a teammate, once they walk over to it.
  const teammate = sim.players.get('b');
  teammate.x = fragment.pixel.x;
  teammate.y = fragment.pixel.y;
  const third = sim.interact('b', fragment.id);
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'already-collected');
  assert.equal(sim.collected.size, 1);
});

test('an interaction with something that does not exist is refused', () => {
  const sim = coop();
  assert.equal(sim.interact('a', 'fragment-does-not-exist').ok, false);
  assert.equal(sim.interact('ghost-player', 'fragment-1').ok, false);
});

test('a security door stays locked until its rule is met', () => {
  const sim = coop();
  const door = sim.plan.doors[0];
  const player = sim.players.get('a');
  player.x = door.pixel.x;
  player.y = door.pixel.y;
  const locked = sim.interact('a', door.id);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, 'locked');

  // Satisfy the rule by collecting what it asks for.
  for (const fragment of sim.plan.interactables.filter((o) => o.type === 'fragment')) {
    sim.collected.add(fragment.id);
    if (sim.collected.size >= (door.rule?.minFragments ?? 99)) break;
  }
  const opened = sim.interact('a', door.id);
  assert.equal(opened.ok, true);
  assert.ok(sim.doorsOpen.has(door.id));
});

test('extraction needs the fragments, and finishing it ends the match for the survivors', () => {
  const sim = coop();
  const extraction = sim.plan.interactables.find((o) => o.type === 'extraction');
  const player = sim.players.get('a');
  player.x = extraction.pixel.x;
  player.y = extraction.pixel.y;

  run(sim, EXTRACTION_SECONDS + 1);
  assert.equal(sim.outcome, null, 'no fragments, so no extraction');

  for (const fragment of sim.plan.interactables.filter((o) => o.type === 'fragment')) sim.collected.add(fragment.id);
  run(sim, EXTRACTION_SECONDS + 1);
  assert.equal(sim.outcome?.winner, 'survivors');
  assert.equal(sim.outcome?.reason, 'extracted');
});

test('a match cannot change its result once it has ended', () => {
  const sim = coop();
  sim.finish('survivors', 'extracted');
  const first = sim.outcome;
  sim.finish('hunter', 'all-survivors-caught');
  assert.equal(sim.outcome, first);
});

test('abilities enforce charges, cooldowns and role', () => {
  const sim = coop();
  assert.equal(sim.useAbility('a', ABILITY.BOMB).ok, true);
  const cooling = sim.useAbility('a', ABILITY.BOMB);
  assert.equal(cooling.ok, false);
  assert.equal(cooling.reason, 'cooling-down');
  assert.equal(sim.players.get('a').abilities[ABILITY.BOMB].charges, 2);

  assert.equal(sim.useAbility('a', 'god-mode').ok, false);
  assert.equal(sim.useAbility('nobody', ABILITY.PULSE).ok, false);

  // Burn the bomb's charges: the third use works, the fourth does not.
  const player = sim.players.get('a');
  player.abilities[ABILITY.BOMB].cooldownUntil = 0;
  assert.equal(sim.useAbility('a', ABILITY.BOMB).ok, true);
  player.abilities[ABILITY.BOMB].cooldownUntil = 0;
  assert.equal(sim.useAbility('a', ABILITY.BOMB).ok, true);
  player.abilities[ABILITY.BOMB].cooldownUntil = 0;
  const empty = sim.useAbility('a', ABILITY.BOMB);
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, 'no-charges');
});

test('a noise bomb pulls the server Hunter towards the noise', () => {
  const sim = coop();
  const before = { x: sim.hunter.x, y: sim.hunter.y };
  sim.useAbility('a', ABILITY.BOMB);
  assert.equal(sim.hunter.state, 'investigate');
  run(sim, 2);
  const moved = Math.hypot(sim.hunter.x - before.x, sim.hunter.y - before.y);
  assert.ok(moved > 0, 'the Hunter must react to the noise');
});

test('a cloak shortens how far the Hunter can see', () => {
  const sim = coop();
  const player = sim.players.get('a');
  const hunter = sim.hunter;
  player.x = hunter.x + 200;
  player.y = hunter.y;
  assert.ok(sim.pickHunterTarget(), 'an exposed survivor should be seen at 200px');
  sim.useAbility('a', ABILITY.CLOAK);
  assert.equal(sim.pickHunterTarget(), null, 'a cloaked survivor at 200px should not be seen');
});

test('the server Hunter is the only authority in co-op and catches survivors', () => {
  const sim = coop();
  const player = sim.players.get('a');
  player.x = sim.hunter.x;
  player.y = sim.hunter.y;
  sim.step(0.05);
  assert.equal(player.alive, false);
  assert.ok(sim.drainEvents().some((e) => e.type === 'caught'));
});

test('the match ends when every survivor is caught', () => {
  const sim = coop();
  for (const player of sim.survivors) {
    player.x = sim.hunter.x;
    player.y = sim.hunter.y;
  }
  sim.step(0.05);
  assert.equal(sim.outcome?.winner, 'hunter');
});

test('a disconnected survivor stops moving but keeps their body in the roster', () => {
  const sim = coop();
  const player = sim.players.get('a');
  sim.setIntent('a', { moveX: 1, moveY: 0, sprint: false });
  sim.disconnect('a');
  const start = player.x;
  run(sim, 1);
  assert.equal(player.x, start);
  assert.equal(player.connected, false);
  assert.equal(sim.survivors.length, 2);
});

test('in asymmetric mode the Hunter player moves the Hunter and survivors cannot', () => {
  const sim = asymmetric();
  const hunterStart = { x: sim.hunter.x, y: sim.hunter.y };
  // A survivor trying to move the Hunter is ignored.
  assert.equal(sim.setIntent('a', { moveX: 1, moveY: 0 }, { asHunter: true }), true, 'a is a survivor, so this is a survivor intent');
  run(sim, 0.5);
  assert.equal(sim.hunter.x, hunterStart.x, 'the survivor did not move the Hunter');

  assert.equal(sim.setIntent('b', { moveX: 1, moveY: 0, sprint: false }), true);
  run(sim, 1);
  assert.ok(Math.hypot(sim.hunter.x - hunterStart.x, sim.hunter.y - hunterStart.y) > 0, 'the Hunter player moved the Hunter');
});

test('the Hunter player cannot collect fragments', () => {
  const sim = asymmetric();
  const fragment = sim.plan.interactables.find((o) => o.type === 'fragment');
  sim.hunter.x = fragment.pixel.x;
  sim.hunter.y = fragment.pixel.y;
  const attempt = sim.interact('b', fragment.id);
  assert.equal(attempt.ok, false);
  assert.equal(attempt.reason, 'not-a-survivor');
  assert.equal(sim.collected.size, 0);
});

test('the Hunter player is held to the same collision rules as anyone else', () => {
  const sim = asymmetric();
  sim.setIntent('b', { moveX: -1, moveY: -1, sprint: false });
  run(sim, 8);
  assert.ok(sim.walkable(sim.hunter.x, sim.hunter.y), 'the Hunter must stay on a floor tile');
});

test('the snapshot is compact and carries only authoritative state', () => {
  const sim = coop();
  run(sim, 0.5);
  const snapshot = sim.snapshot();
  assert.ok(Array.isArray(snapshot.players[0]), 'players are arrays, not fat objects');
  assert.equal(snapshot.players[0].length, 7);
  assert.ok(Array.isArray(snapshot.hunter));
  assert.ok(JSON.stringify(snapshot).length < 2000, 'a snapshot must stay small');
  assert.equal(snapshot.outcome, null);
});

test('events are drained once and never replayed twice', () => {
  const sim = coop();
  const fragment = sim.plan.interactables.find((o) => o.type === 'fragment');
  const player = sim.players.get('a');
  player.x = fragment.pixel.x;
  player.y = fragment.pixel.y;
  sim.interact('a', fragment.id);
  const first = sim.drainEvents();
  assert.ok(first.some((e) => e.type === 'fragment'));
  assert.deepEqual(sim.drainEvents(), []);
});
