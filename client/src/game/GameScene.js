import Phaser from 'phaser';
import { buildTextures, hash2d } from './pixelArt.js';
import { playerColor } from './palette.js';
import { Sfx } from './sfx.js';

const TILE_SIZE = 48;
const WALK_FRAME_MS = 120;
const MOVE_SEND_MS = 105;
const BOMB_FUSE_MS = 2200;

const POWERUP_LABELS = {
  range: { text: 'RANGE UP', color: '#ff5c6b', texture: 'powerup-range' },
  speed: { text: 'SPEED UP', color: '#7ee6ff', texture: 'powerup-speed' },
};

const KEY_DIRECTIONS = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

export class GameScene extends Phaser.Scene {
  constructor() {
    super('GameScene');
  }

  create() {
    buildTextures(this);
    this.sfx = this.sfx || new Sfx();

    this.layers = {
      floor: this.add.container(0, 0).setDepth(0),
      decals: this.add.container(0, 0).setDepth(1),
      walls: this.add.container(0, 0).setDepth(5),
      coins: this.add.container(0, 0).setDepth(8),
      powerups: this.add.container(0, 0).setDepth(10),
      bombs: this.add.container(0, 0).setDepth(15),
      players: this.add.container(0, 0).setDepth(20),
      flames: this.add.container(0, 0).setDepth(30),
      fx: this.add.container(0, 0).setDepth(40),
    };

    this.wallSprites = new Map();
    this.playerSprites = new Map();
    this.playersById = new Map();
    this.bombSprites = new Map();
    this.coinSprites = new Map();
    this.powerupSprites = new Map();
    this.flameSprites = new Map();
    this.map = [];
    this.mapWidth = 15;
    this.mapHeight = 11;
    this.activeRound = false;
    this.localInvulnerable = false;
    this.localAlive = true;
    this.held = new Map();
    this.lastSentAt = 0;
    this.sendCooldownMs = MOVE_SEND_MS;
    this.onMove = null;
    this.onBomb = null;
    this.onDamage = null;
    this.onToast = null;

    this.bindInput();
  }

  bindInput() {
    this.handleKeyDown = (event) => {
      this.sfx?.ensure();
      if (!this.activeRound) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(event.target.tagName)) {
        return;
      }

      const direction = KEY_DIRECTIONS[event.code];
      if (direction) {
        event.preventDefault();
        if (event.repeat) return;
        this.setHeldDirection(direction, true);
        this.trySendMove(true);
        return;
      }

      if (event.code === 'Space' || event.code === 'KeyE') {
        event.preventDefault();
        if (!event.repeat) this.triggerBomb();
      }
    };

    this.handleKeyUp = (event) => {
      if (!this.activeRound) return;
      const direction = KEY_DIRECTIONS[event.code];
      if (direction) {
        event.preventDefault();
        this.setHeldDirection(direction, false);
      }
    };

    this.handleBlur = () => {
      this.held.clear();
    };

    document.addEventListener('keydown', this.handleKeyDown);
    document.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.events.once('shutdown', () => {
      document.removeEventListener('keydown', this.handleKeyDown);
      document.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleBlur);
    });
  }

  setHeldDirection(direction, pressed) {
    if (pressed) this.held.set(direction, performance.now());
    else this.held.delete(direction);
  }

  triggerBomb() {
    if (!this.activeRound) return;
    if (this.localAlive === false) return;
    if (this.localInvulnerable) {
      this.onToast?.('Still recovering — no bombs while invulnerable');
      return;
    }
    this.onBomb?.();
  }

  trySendMove(force = false) {
    if (!this.activeRound || this.held.size === 0) return;
    const now = performance.now();
    if (!force && now - this.lastSentAt < this.sendCooldownMs) return;

    let direction = null;
    let latest = -1;
    for (const [name, pressedAt] of this.held.entries()) {
      if (pressedAt > latest) {
        latest = pressedAt;
        direction = name;
      }
    }

    if (!direction) return;
    this.lastSentAt = now;
    this.onMove?.(direction);
    this.sfx?.step();
  }

  beginGame(payload) {
    this.resetBoard();
    this.localPlayerId = payload.localPlayerId;
    this.map = payload.map.map((row) => [...row]);
    this.mapWidth = payload.width ?? this.map[0]?.length ?? 15;
    this.mapHeight = payload.height ?? this.map.length ?? 11;
    this.cameras.main.setBounds(0, 0, this.mapWidth * TILE_SIZE, this.mapHeight * TILE_SIZE);
    this.cameras.main.setZoom(1);
    this.activeRound = true;
    this.localAlive = true;
    this.held.clear();
    this.lastSentAt = 0;
    this.sendCooldownMs = MOVE_SEND_MS;

    this.buildBoard();
    this.applyState({
      ...payload.state,
      events: payload.state.events ?? [],
    });
  }

  stopGame() {
    this.activeRound = false;
    this.localInvulnerable = false;
    this.held.clear();
    this.tweens.killAll();
    this.resetBoard();
  }

  resetBoard() {
    this.tweens.killAll();
    for (const layer of Object.values(this.layers)) layer.removeAll(true);
    this.wallSprites?.clear();
    this.playerSprites?.clear();
    this.bombSprites?.clear();
    this.coinSprites?.clear();
    this.powerupSprites?.clear();
    this.flameSprites?.clear();
    this.map = [];
  }

  tileCenter(x, y) {
    return {
      x: x * TILE_SIZE + TILE_SIZE / 2,
      y: y * TILE_SIZE + TILE_SIZE / 2,
    };
  }

  tileKey(x, y) {
    return `${x},${y}`;
  }

  buildBoard() {
    for (let y = 0; y < this.map.length; y += 1) {
      for (let x = 0; x < this.map[y].length; x += 1) {
        const center = this.tileCenter(x, y);
        const variant = Math.floor(hash2d(x, y, 7) * 4) % 4;

        const grass = this.add.image(center.x, center.y, `grass-${variant}`).setScale(3);
        this.layers.floor.add(grass);

        if (this.map[y][x] === 0) {
          const decorRoll = hash2d(x, y, 91);
          if (decorRoll > 0.84) {
            const flower = this.add
              .image(center.x, center.y, `flower-${Math.floor(decorRoll * 10) % 3}`)
              .setScale(3);
            this.layers.decals.add(flower);
          } else if (decorRoll < 0.07) {
            const pebble = this.add.image(center.x, center.y, 'pebble').setScale(3);
            this.layers.decals.add(pebble);
          }
        }

        if (this.map[y][x] === 1) {
          const wall = this.add
            .image(center.x, center.y, `wall-stone-${Math.floor(hash2d(x, y, 31) * 2)}`)
            .setScale(3);
          this.layers.walls.add(wall);
          this.wallSprites.set(this.tileKey(x, y), wall);
        } else if (this.map[y][x] === 2) {
          const wall = this.add
            .image(center.x, center.y, `wall-brick-${Math.floor(hash2d(x, y, 41) * 2)}`)
            .setScale(3);
          this.layers.walls.add(wall);
          this.wallSprites.set(this.tileKey(x, y), wall);
        }
      }
    }
  }

  applyState(state) {
    if (!this.activeRound) return;

    this.processEvents(state.events ?? []);
    this.mode = state.mode || this.mode || 'coin-rush';
    this.syncDestroyed(state.destroyed ?? []);
    this.syncPlayers(state.players ?? []);
    this.syncBombs(state.bombs ?? []);
    this.syncCoins(state.coins ?? []);
    this.syncPowerups(state.powerups ?? []);
    this.syncFlames(state.flames ?? []);
  }

  processEvents(events) {
    for (const event of events) {
      const center = this.tileCenter(event.x ?? 0, event.y ?? 0);

      if (event.type === 'wall-break') {
        this.removeWall(event.x, event.y, true);
        this.sfx?.wallBreak();
      } else if (event.type === 'player-hit') {
        this.spawnBurst(center.x, center.y, 'spark-white', 8, [0xffffff, 0xff7b6b, 0xffd447]);
        this.cameras.main.shake(130, 0.006);
        this.sfx?.hit();
        if (event.playerId === this.localPlayerId) this.onDamage?.();
      } else if (event.type === 'coin-pickup') {
        if (event.special > 0) {
          this.spawnBurst(center.x, center.y, 'spark-white', 12, [
            0x7ee6ff, 0xb39bff, 0xffffff,
          ]);
          this.sfx?.gem();
          if (event.playerId === this.localPlayerId) {
            this.spawnFloatingText(center.x, center.y - 14, `GEM +${event.amount}`, '#7ee6ff');
            this.onToast?.(`Special gem! +${event.amount} coins`);
          }
        } else {
          this.spawnBurst(center.x, center.y, 'spark-gold', 6, [
            0xffd447, 0xfff3b0, 0xff9f1c,
          ]);
          this.sfx?.coin();
          if (event.playerId === this.localPlayerId) {
            this.spawnFloatingText(center.x, center.y - 10, `+${event.amount}`, '#ffd447');
          }
        }
      } else if (event.type === 'powerup-pickup') {
        const info = POWERUP_LABELS[event.powerupType] ?? POWERUP_LABELS.range;
        this.spawnBurst(
          center.x,
          center.y,
          event.powerupType === 'speed' ? 'spark-white' : 'spark-gold',
          10,
          event.powerupType === 'speed'
            ? [0x7ee6ff, 0xb9f4ff, 0xffffff]
            : [0xff4f5f, 0xff7b7b, 0xfff8df],
        );
        this.sfx?.powerup();
        const label = event.applied ? info.text : 'MAX!';
        this.spawnFloatingText(center.x, center.y - 14, label, info.color);
        if (event.playerId === this.localPlayerId && event.applied) {
          this.onToast?.(`${info.text} — ${event.powerupType === 'range' ? `blast ${event.range}` : 'faster movement'}`);
        }
      } else if (event.type === 'bomb-place') {
        this.sfx?.bombPlace();
      } else if (event.type === 'explosion') {
        this.cameras.main.shake(100, 0.004);
        this.spawnBurst(center.x, center.y, 'spark-gold', 7, [0xffd447, 0xff7b2f, 0xff4f38]);
        this.sfx?.explosion();
      } else if (event.type === 'player-eliminated') {
        this.spawnBurst(center.x, center.y, 'spark-white', 14, [0xffffff, 0xff5c6b, 0xffd447]);
        this.cameras.main.shake(160, 0.008);
        this.sfx?.death();
        if (event.playerId === this.localPlayerId) {
          this.onToast?.('You were eliminated!');
        }
      } else if (event.type === 'bomb-move') {
        this.sfx?.push();
      } else if (event.type === 'player-left') {
        this.onToast?.(`${event.playerId === this.localPlayerId ? 'You' : 'A player'} left the match.`);
      }
    }
  }

  syncPlayers(players) {
    const seen = new Set();
    this.playersById = new Map(players.map((p) => [p.id, p]));

    for (const state of players) {
      seen.add(state.id);
      let player = this.playerSprites.get(state.id);
      const center = this.tileCenter(state.x, state.y);

      if (!player) {
        player = this.createPlayer(state, center);
        this.playerSprites.set(state.id, player);
      }

      player.targetX = center.x;
      player.targetY = center.y;
      player.dir = state.dir;
      player.colorIndex = state.colorIndex;
      player.invulnerable = state.invulnerable;
      player.coins = state.coins;
      player.alive = state.alive !== false;
      player.lives = state.lives ?? 0;
      player.rangeLevel = state.rangeLevel ?? 0;
      player.speedLevel = state.speedLevel ?? 0;
      player.rangeAura.setVisible(player.rangeLevel > 0);
      player.speedAura.setVisible(player.speedLevel > 0);

      if (state.id === this.localPlayerId) {
        this.localInvulnerable = state.invulnerable;
        this.localAlive = state.alive !== false;
        if (state.moveCooldownMs) {
          this.sendCooldownMs = Math.max(50, Math.min(MOVE_SEND_MS, state.moveCooldownMs - 10));
        }
      }

      if (player.name !== state.name) {
        player.name = state.name;
        player.label.setText(state.name);
      }

      this.updatePlayerStatus(player, state);

      player.indicator.setVisible(state.id === this.localPlayerId && player.alive);
      player.container.setAlpha(player.alive ? 1 : 0.28);
      player.container.setDepth(player.alive ? 20 : 6);
    }

    for (const [id, player] of this.playerSprites.entries()) {
      if (seen.has(id)) continue;
      player.container.destroy(true);
      this.playerSprites.delete(id);
    }
  }

  updatePlayerStatus(player, state) {
    if (!player.status) return;
    if (this.mode === 'ffa') {
      const lives = Math.max(0, state.lives ?? 0);
      player.status.setText(lives > 0 ? '\u25CF '.repeat(lives).trim() : 'X');
      player.status.setColor(lives <= 1 ? '#ff6b6b' : '#ff4d4d');
      player.status.setVisible(true);
    } else {
      const parts = [`\u25CF ${state.coins ?? 0}`];
      if ((state.rangeLevel ?? 0) > 0) parts.push(`R${state.rangeLevel}`);
      if ((state.speedLevel ?? 0) > 0) parts.push(`S${state.speedLevel}`);
      player.status.setText(parts.join('  '));
      player.status.setColor('#ffd447');
      player.status.setVisible(true);
    }
  }

  createPlayer(state, center) {
    const palette = playerColor(state.colorIndex);
    const container = this.add.container(center.x, center.y);
    const shadow = this.add.image(0, 12, 'shadow').setScale(3).setAlpha(0.9);
    const rangeAura = this.add.image(0, 5, 'aura-range').setScale(3).setAlpha(0.55);
    const speedAura = this.add.image(0, 12, 'aura-speed').setScale(3).setAlpha(0.65);
    rangeAura.setVisible(false);
    speedAura.setVisible(false);
    const sprite = this.add.image(0, 0, `player-${state.colorIndex}-down-0`).setScale(3);
    const status = this.add
      .text(0, -43, '', {
        fontFamily: 'Silkscreen, monospace',
        fontSize: '8px',
        color: '#ffe17a',
        stroke: '#10172d',
        strokeThickness: 3,
        resolution: 2,
      })
      .setOrigin(0.5, 1);
    const label = this.add
      .text(0, -27, state.name, {
        fontFamily: 'Silkscreen, monospace',
        fontSize: '9px',
        color: '#fff8df',
        backgroundColor: '#101a38',
        padding: { x: 3, y: 2 },
        resolution: 2,
      })
      .setOrigin(0.5, 1);
    const indicator = this.add.image(0, -60, 'you-arrow').setScale(2.4);

    container.add([shadow, rangeAura, speedAura, sprite, status, label, indicator]);
    this.layers.players.add(container);

    return {
      container,
      sprite,
      label,
      status,
      indicator,
      rangeAura,
      speedAura,
      dir: state.dir,
      name: state.name,
      targetX: center.x,
      targetY: center.y,
      walkClock: 0,
      invulnerable: state.invulnerable,
      colorIndex: state.colorIndex,
      coins: state.coins,
      lives: state.lives ?? 0,
      alive: state.alive !== false,
      rangeLevel: state.rangeLevel ?? 0,
      speedLevel: state.speedLevel ?? 0,
    };
  }

  getBombBlastTiles(x, y, range) {
    const tiles = [{ x, y }];
    const dirs = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
    ];
    for (const dir of dirs) {
      for (let step = 1; step <= range; step += 1) {
        const tx = x + dir.dx * step;
        const ty = y + dir.dy * step;
        const tile = this.map?.[ty]?.[tx];
        if (tile === undefined || tile === 1) break; // stone or out
        tiles.push({ x: tx, y: ty });
        if (tile === 2) break; // brick stops blast
      }
    }
    return tiles;
  }

  renderBombRadius(entry, bomb) {
    const key = `${bomb.x},${bomb.y},${bomb.range ?? 2}`;
    if (entry.radiusKey === key && entry.radiusTiles?.length) return;
    if (entry.radiusTiles) {
      for (const obj of entry.radiusTiles) obj.destroy();
    }
    entry.radiusTiles = [];
    entry.radiusKey = key;
    const tiles = this.getBombBlastTiles(bomb.x, bomb.y, bomb.range ?? 2);
    for (const tile of tiles) {
      const center = this.tileCenter(tile.x, tile.y);
      const rect = this.add.rectangle(center.x, center.y, TILE_SIZE - 2, TILE_SIZE - 2, 0xff5a4a, 0.18);
      rect.setStrokeStyle(1, 0xff8a70, 0.35);
      rect.setDepth(7);
      this.layers.decals.add(rect);
      entry.radiusTiles.push(rect);
    }
  }

  syncBombs(bombs) {
    const seen = new Set();

    for (const bomb of bombs) {
      seen.add(bomb.id);
      let entry = this.bombSprites.get(bomb.id);
      const center = this.tileCenter(bomb.x, bomb.y);

      if (!entry) {
        const sprite = this.add.image(center.x, center.y, 'bomb-0').setScale(0);
        const rangeLabel = this.add
          .text(center.x, center.y - 1, '2', {
            fontFamily: 'Silkscreen, monospace',
            fontSize: '12px',
            color: '#fff8df',
            stroke: '#1a1020',
            strokeThickness: 4,
            resolution: 2,
          })
          .setOrigin(0.5)
          .setDepth(16);
        this.layers.bombs.add(sprite);
        this.layers.bombs.add(rangeLabel);
        this.tweens.add({
          targets: sprite,
          scale: 3,
          duration: 190,
          ease: 'Back.Out',
        });
        entry = { sprite, rangeLabel, fuseLeftMs: bomb.fuseLeftMs, range: bomb.range ?? 2, radiusTiles: [], radiusKey: '', ownerId: bomb.ownerId };
        this.bombSprites.set(bomb.id, entry);
      }

      entry.fuseLeftMs = bomb.fuseLeftMs;
      entry.fuseMs = bomb.fuseMs ?? entry.fuseMs ?? BOMB_FUSE_MS;
      entry.range = bomb.range ?? entry.range ?? 2;
      entry.ownerId = bomb.ownerId;
      entry.sprite.setPosition(center.x, center.y);
      entry.rangeLabel.setPosition(center.x, center.y - 1);

      const secondsLeft = Math.max(0, Math.ceil((entry.fuseLeftMs ?? 0) / 1000));
      entry.rangeLabel.setText(String(secondsLeft));

      const ratio = Phaser.Math.Clamp((entry.fuseLeftMs ?? entry.fuseMs) / (entry.fuseMs || BOMB_FUSE_MS), 0, 1);
      let base = { r: 255, g: 255, b: 255 };
      if (this.mode === 'ffa') {
        const owner = this.playersById?.get(bomb.ownerId);
        if (owner) {
          const c = Phaser.Display.Color.HexStringToColor(playerColor(owner.colorIndex).body);
          base = { r: c.red, g: c.green, b: c.blue };
        }
      }
      const tint = Phaser.Display.Color.Interpolate.ColorWithColor(
        { r: 255, g: 70, b: 70 },
        base,
        100,
        Math.round(ratio * 100),
      );
      entry.sprite.setTint(Phaser.Display.Color.GetColor(tint.r, tint.g, tint.b));
      entry.rangeLabel.setColor(ratio < 0.35 ? '#ffd0d0' : '#fff8df');

      this.renderBombRadius(entry, bomb);
    }

    for (const [id, entry] of this.bombSprites.entries()) {
      if (seen.has(id)) continue;
      entry.sprite.destroy();
      entry.rangeLabel?.destroy();
      if (entry.radiusTiles) for (const obj of entry.radiusTiles) obj.destroy();
      this.bombSprites.delete(id);
    }
  }

  syncCoins(coins) {
    const groups = new Map();
    for (const coin of coins) {
      const kind = coin.kind === 'gem' ? 'gem' : 'coin';
      const key = `${coin.x},${coin.y},${kind}`;
      const group = groups.get(key) || { x: coin.x, y: coin.y, kind, count: 0 };
      group.count += 1;
      groups.set(key, group);
    }

    const seen = new Set();
    for (const [key, group] of groups.entries()) {
      seen.add(key);
      let entry = this.coinSprites.get(key);
      const center = this.tileCenter(group.x, group.y);

      if (!entry) {
        const sprite = this.add.image(center.x, center.y, `${group.kind}-0`).setScale(0);
        const countLabel = this.add.text(center.x + 10, center.y - 10, '', {
          fontFamily: 'Silkscreen, monospace',
          fontSize: '9px',
          color: '#fff8df',
          stroke: '#10172d',
          strokeThickness: 3,
          resolution: 2,
        }).setOrigin(0.5).setDepth(9);
        this.layers.coins.add(sprite);
        this.layers.coins.add(countLabel);
        this.tweens.add({
          targets: sprite,
          scale: group.kind === 'gem' ? 3.2 : 3,
          duration: group.kind === 'gem' ? 260 : 180,
          ease: 'Back.Out',
        });
        entry = {
          sprite,
          countLabel,
          kind: group.kind,
          baseX: center.x,
          baseY: center.y,
          phase: ((group.x * 7 + group.y * 13) % 17) * 0.4,
          count: group.count,
        };
        this.coinSprites.set(key, entry);
      }

      if (entry.kind !== group.kind) {
        entry.kind = group.kind;
        entry.sprite.setTexture(`${group.kind}-0`);
      }

      entry.count = group.count;
      entry.baseX = center.x;
      entry.baseY = center.y;
      entry.sprite.setPosition(center.x, center.y);
      entry.countLabel.setPosition(center.x + 10, center.y - 10);
      entry.countLabel.setText(group.count > 1 ? String(group.count) : '');
      entry.countLabel.setVisible(group.count > 1);
    }

    for (const [key, entry] of this.coinSprites.entries()) {
      if (seen.has(key)) continue;
      entry.sprite.destroy();
      entry.countLabel?.destroy();
      this.coinSprites.delete(key);
    }
  }

  syncPowerups(powerups) {
    const seen = new Set();

    for (const powerup of powerups) {
      seen.add(powerup.id);
      let entry = this.powerupSprites.get(powerup.id);
      const center = this.tileCenter(powerup.x, powerup.y);

      if (!entry) {
        const sprite = this.add
          .image(center.x, center.y, `powerup-${powerup.type}`)
          .setScale(0);
        this.layers.powerups.add(sprite);
        this.tweens.add({
          targets: sprite,
          scale: 2.7,
          duration: 220,
          ease: 'Back.Out',
        });
        entry = {
          sprite,
          type: powerup.type,
          baseX: center.x,
          baseY: center.y,
          phase: (powerup.id % 13) * 0.5,
        };
        this.powerupSprites.set(powerup.id, entry);
      }

      if (entry.type !== powerup.type) {
        entry.type = powerup.type;
        entry.sprite.setTexture(`powerup-${powerup.type}`);
      }

      entry.baseX = center.x;
      entry.baseY = center.y;
      entry.sprite.setPosition(center.x, center.y);
    }

    for (const [id, entry] of this.powerupSprites.entries()) {
      if (seen.has(id)) continue;
      entry.sprite.destroy();
      this.powerupSprites.delete(id);
    }
  }

  syncFlames(flames) {
    const seen = new Set();

    for (const flame of flames) {
      const key = this.tileKey(flame.x, flame.y);
      seen.add(key);
      let entry = this.flameSprites.get(key);
      const center = this.tileCenter(flame.x, flame.y);

      if (!entry) {
        const sprite = this.add
          .image(center.x, center.y, `flame-${flame.kind}-0`)
          .setScale(3);
        this.layers.flames.add(sprite);
        entry = { sprite, kind: flame.kind };
        this.flameSprites.set(key, entry);
      }

      if (entry.kind !== flame.kind) {
        entry.kind = flame.kind;
        entry.sprite.setTexture(`flame-${flame.kind}-0`);
      }
    }

    for (const [key, entry] of this.flameSprites.entries()) {
      if (seen.has(key)) continue;
      entry.sprite.destroy();
      this.flameSprites.delete(key);
    }
  }

  syncDestroyed(destroyed) {
    for (const tile of destroyed) {
      if (this.map[tile.y]?.[tile.x] !== 0) {
        this.removeWall(tile.x, tile.y, false);
      }
    }
  }

  removeWall(x, y, animate) {
    const key = this.tileKey(x, y);
    const wall = this.wallSprites.get(key);
    if (!wall) return;

    const center = this.tileCenter(x, y);
    const isBrick = this.map[y]?.[x] === 2;

    if (animate) {
      this.spawnDebris(center.x, center.y, isBrick ? 'debris-brick' : 'debris-stone', isBrick ? 7 : 5);
    }

    wall.destroy();
    this.wallSprites.delete(key);
    if (this.map[y]) this.map[y][x] = 0;
  }

  spawnBurst(x, y, texture, count, tints) {
    for (let index = 0; index < count; index += 1) {
      const spark = this.add.image(x, y, texture).setScale(2.5);
      spark.setTint(tints[index % tints.length]);
      this.layers.fx.add(spark);

      const angle = Math.random() * Math.PI * 2;
      const distance = 12 + Math.random() * 22;

      this.tweens.add({
        targets: spark,
        x: x + Math.cos(angle) * distance,
        y: y + Math.sin(angle) * distance,
        alpha: 0,
        scale: 1,
        duration: 320 + Math.random() * 260,
        ease: 'Cubic.Out',
        onComplete: () => spark.destroy(),
      });
    }
  }

  spawnDebris(x, y, texture, count) {
    for (let index = 0; index < count; index += 1) {
      const debris = this.add
        .image(x + (Math.random() - 0.5) * 20, y + (Math.random() - 0.5) * 16, texture)
        .setScale(2.2);
      this.layers.fx.add(debris);

      this.tweens.add({
        targets: debris,
        x: debris.x + (Math.random() - 0.5) * 46,
        y: debris.y + (Math.random() - 0.5) * 36,
        angle: Math.random() * 240 - 120,
        alpha: 0,
        duration: 340 + Math.random() * 260,
        ease: 'Quad.Out',
        onComplete: () => debris.destroy(),
      });
    }
  }

  spawnFloatingText(x, y, text, color) {
    const label = this.add
      .text(x, y, text, {
        fontFamily: 'Silkscreen, monospace',
        fontSize: '10px',
        color,
        stroke: '#10172d',
        strokeThickness: 3,
        resolution: 2,
      })
      .setOrigin(0.5);
    this.layers.fx.add(label);

    this.tweens.add({
      targets: label,
      y: y - 26,
      alpha: 0,
      duration: 760,
      ease: 'Cubic.Out',
      onComplete: () => label.destroy(),
    });
  }

  update(_time, delta) {
    if (!this.activeRound) return;

    this.trySendMove();

    for (const player of this.playerSprites.values()) {
      const dx = player.targetX - player.container.x;
      const dy = player.targetY - player.container.y;
      const catchUp = 1 - Math.exp(-delta / 48);

      player.container.x += dx * catchUp;
      player.container.y += dy * catchUp;

      const moving = Math.abs(dx) + Math.abs(dy) > 0.7;
      if (moving) player.walkClock += delta;
      else player.walkClock = 0;

      const side = player.dir === 'left' || player.dir === 'right';
      const direction = side ? 'side' : player.dir === 'up' ? 'up' : 'down';
      const frame = moving ? Math.floor(player.walkClock / WALK_FRAME_MS) % 2 : 0;
      const key = `player-${player.colorIndex}-${direction}-${frame}`;

      if (player.sprite.texture.key !== key) player.sprite.setTexture(key);
      player.sprite.setFlipX(player.dir === 'left');
      player.sprite.setAlpha(
        player.invulnerable && Math.floor(this.time.now / 90) % 2 === 0 ? 0.35 : 1,
      );

      if (player.rangeAura.visible) {
        player.rangeAura.setAlpha(0.42 + Math.sin(this.time.now / 190) * 0.12);
      }
      if (player.speedAura.visible) {
        player.speedAura.setAlpha(0.48 + Math.sin(this.time.now / 110) * 0.18);
      }
      if (player.indicator.visible) {
        player.indicator.y = -60 + Math.sin(this.time.now / 120) * 2;
      }
    }

    for (const [id, powerup] of this.powerupSprites.entries()) {
      powerup.sprite.x = powerup.baseX;
      powerup.sprite.y =
        powerup.baseY + Math.sin(this.time.now / 280 + powerup.phase) * 3;
      powerup.sprite.setAlpha(0.88 + Math.sin(this.time.now / 170 + powerup.phase) * 0.12);
    }

    for (const [id, bomb] of this.bombSprites.entries()) {
      bomb.fuseLeftMs = Math.max(0, (bomb.fuseLeftMs ?? BOMB_FUSE_MS) - delta);
      const frame = Math.floor(this.time.now / 140 + id * 0.35) % 3;
      const key = `bomb-${frame}`;
      if (bomb.sprite.texture.key !== key) bomb.sprite.setTexture(key);
      bomb.sprite.setAlpha(bomb.fuseLeftMs < 700 && Math.floor(this.time.now / 85) % 2 === 0 ? 0.5 : 1);

      if (bomb.rangeLabel) {
        const secondsLeft = Math.max(0, Math.ceil((bomb.fuseLeftMs ?? 0) / 1000));
        bomb.rangeLabel.setText(String(secondsLeft));
        const ratio = Phaser.Math.Clamp((bomb.fuseLeftMs ?? (bomb.fuseMs || BOMB_FUSE_MS)) / (bomb.fuseMs || BOMB_FUSE_MS), 0, 1);
        let base = { r: 255, g: 255, b: 255 };
        if (this.mode === 'ffa') {
          const owner = this.playersById?.get(bomb.ownerId);
          if (owner) {
            const c = Phaser.Display.Color.HexStringToColor(playerColor(owner.colorIndex).body);
            base = { r: c.red, g: c.green, b: c.blue };
          }
        }
        bomb.sprite.setTint(Phaser.Display.Color.GetColor(Phaser.Math.Linear(255, base.r, ratio), Phaser.Math.Linear(70, base.g, ratio), Phaser.Math.Linear(70, base.b, ratio)));
        bomb.rangeLabel.setColor(ratio < 0.35 ? '#ffd0d0' : '#fff8df');
      }
    }

    for (const coin of this.coinSprites.values()) {
      const isGem = coin.kind === 'gem';
      const frame = Math.floor(this.time.now / (isGem ? 110 : 150) + coin.phase) % 4;
      const key = `${isGem ? 'gem' : 'coin'}-${frame}`;
      if (coin.sprite.texture.key !== key) coin.sprite.setTexture(key);
      coin.sprite.x = coin.baseX;
      coin.sprite.y =
        coin.baseY + Math.sin(this.time.now / (isGem ? 240 : 330) + coin.phase) * (isGem ? 3 : 2);
      if (coin.countLabel) {
        coin.countLabel.x = coin.baseX + 10;
        coin.countLabel.y = coin.sprite.y - 10;
      }
    }

    for (const [key, flame] of this.flameSprites.entries()) {
      const frame = Math.floor(this.time.now / 75 + key.length) % 3;
      const texture = `flame-${flame.kind}-${frame}`;
      if (flame.sprite.texture.key !== texture) flame.sprite.setTexture(texture);
    }
  }
}
