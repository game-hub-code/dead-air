import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { ATMOSPHERE_CONFIG } from '../../../../shared/constants/equipment.js';
import { LAYERS } from '../../../../shared/constants/layers.js';

const DEPTH = { DARKNESS: LAYERS.DARKNESS, DANGER: LAYERS.DANGER, ANOMALY: LAYERS.ANOMALY };
const LIGHT_TEXTURE = 'deadair-light-gradient';

/**
 * Phase 6 atmosphere: a single dark layer with punched-out light, flickering
 * emergency lights, a danger vignette and the occasional anomaly.
 *
 * Deliberately cheap: one RenderTexture redrawn ~16 times a second (not every
 * frame), a handful of sprites, and no shaders or per-pixel work. On the low
 * graphics setting it keeps only the vignette. Nothing here is drawn above the
 * HUD (depth 60-63 vs HUD 98+), and the player always sits in a lit circle, so
 * readability is preserved.
 */
export class Atmosphere {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.rooms = options.rooms ?? [];
    this.tileSize = options.tileSize ?? 32;
    this.settings = options.settings ?? null;
    this.width = scene.scale.width;
    this.height = scene.scale.height;

    this.refreshTimer = 0;
    this.flicker = 1;
    this.nextAnomalyAt = this.randomAnomalyDelay();
    this.anomaly = null;
    this.emergencyLights = [];
    this.created = false;
  }

  get quality() {
    return this.settings?.graphicsQuality === 'low' ? 'low' : 'high';
  }

  get intensity() {
    return this.settings?.effectsIntensity === 'reduced' ? 0.55 : 1;
  }

  randomAnomalyDelay() {
    const [min, max] = ATMOSPHERE_CONFIG.anomalyIntervalRange;
    return (min + Math.random() * (max - min)) * 1000;
  }

  create() {
    if (this.created) return;
    this.created = true;
    const scene = this.scene;

    this.ensureLightTexture();

    // Hidden image used to erase soft holes out of the darkness layer.
    this.lightBrush = scene.make.image({ key: LIGHT_TEXTURE, add: false }).setOrigin(0.5);

    this.dark = scene.add
      .renderTexture(0, 0, this.width, this.height)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(DEPTH.DARKNESS);

    // Danger vignette: red edge glow, only while the Hunter is hunting.
    this.dangerVignette = scene.add
      .rectangle(this.width / 2, this.height / 2, this.width, this.height, COLORS.emergencyRed, 0)
      .setScrollFactor(0)
      .setDepth(DEPTH.DANGER);

    if (this.quality === 'high') this.createEmergencyLights();
    this.refresh(0, 0);
  }

  ensureLightTexture() {
    if (this.scene.textures.exists(LIGHT_TEXTURE)) return;
    const size = 256;
    const canvasTexture = this.scene.textures.createCanvas(LIGHT_TEXTURE, size, size);
    const ctx = canvasTexture.getContext();
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.85)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    canvasTexture.refresh();
  }

  createEmergencyLights() {
    // A handful of room lights, not one per room: cheap and still reads as a
    // facility with power in some places and not others.
    const rooms = this.rooms.slice(0, 7);
    rooms.forEach((room, index) => {
      const x = (room.x + room.w / 2) * this.tileSize;
      const y = (room.y + room.h / 2) * this.tileSize;
      const colour = index % 3 === 0 ? COLORS.emergencyRed : COLORS.cyan;
      const glow = this.scene.add
        .circle(x, y, 26, colour, 0.05)
        .setDepth(1)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.emergencyLights.push({
        x,
        y,
        glow,
        base: 0.05,
        flickerUntil: 0,
      });
    });
  }

  /** Redraws the darkness layer. Called on an interval, not every frame. */
  refresh(playerPixel, camera) {
    if (!this.dark) return;
    const alpha = ATMOSPHERE_CONFIG.darknessAlpha * this.intensity;
    this.dark.clear();
    this.dark.fill(0x04050a, alpha);

    const screenX = playerPixel.x - camera.scrollX;
    const screenY = playerPixel.y - camera.scrollY;
    const radius = ATMOSPHERE_CONFIG.playerLightRadius * (1 + (this.flicker - 1) * 0.3);
    this.lightBrush.setDisplaySize(radius * 2, radius * 2);
    this.dark.erase(this.lightBrush, screenX, screenY);

    if (this.quality === 'high') {
      for (const light of this.emergencyLights) {
        const lx = light.x - camera.scrollX;
        const ly = light.y - camera.scrollY;
        if (lx < -200 || ly < -200 || lx > this.width + 200 || ly > this.height + 200) continue;
        const r = ATMOSPHERE_CONFIG.emergencyLightRadius * (light.flickerUntil > this.scene.time.now ? 0.35 : 1);
        this.lightBrush.setDisplaySize(r * 2, r * 2);
        this.dark.erase(this.lightBrush, lx, ly);
      }
    }
  }

  /**
   * @param {number} deltaSeconds
   * @param {{playerPixel: {x:number,y:number}, camera: Phaser.Cameras.Scene2D.Camera, danger: string}} context
   */
  update(deltaSeconds, context) {
    if (!this.created) return;
    const { playerPixel, camera, danger = 'quiet' } = context;
    const dt = Number.isFinite(deltaSeconds) ? Math.min(deltaSeconds, 0.25) : 0;
    const now = this.scene.time.now;

    // Light flicker: subtle, and never so dark that the player is lost.
    if (this.quality === 'high') {
      this.flicker = 1 + (Math.random() - 0.5) * ATMOSPHERE_CONFIG.playerLightFlicker;
    }

    this.refreshTimer += dt * 1000;
    if (this.refreshTimer >= ATMOSPHERE_CONFIG.lightRefreshIntervalMs) {
      this.refreshTimer = 0;
      this.refresh(playerPixel, camera);

      for (const light of this.emergencyLights) {
        if (Math.random() < ATMOSPHERE_CONFIG.emergencyLightFlickerChance) {
          light.flickerUntil = now + 120 + Math.random() * 260;
        }
        const on = light.flickerUntil > now;
        light.glow.setAlpha(on ? 0.01 : light.base * this.intensity);
      }
    }

    // Danger vignette.
    const hunting = danger === 'hunting';
    if (hunting) {
      const pulse = (Math.sin(now / 1000 * ATMOSPHERE_CONFIG.dangerPulseSpeed) + 1) / 2;
      this.dangerVignette.setAlpha(ATMOSPHERE_CONFIG.dangerVignetteAlpha * this.intensity * (0.4 + pulse * 0.6));
    } else if (this.dangerVignette.alpha !== 0) {
      this.dangerVignette.setAlpha(0);
    }

    // Occasional anomaly: a thin scan sweep. Never covers the player for long.
    if (this.quality === 'high' && !this.anomaly && now >= this.nextAnomalyAt) {
      this.spawnAnomaly(now);
    }
    if (this.anomaly) {
      this.anomaly.life -= dt * 1000;
      this.anomaly.graphic.x = (this.anomaly.graphic.x + this.width * 1.6 * dt) % (this.width + 40);
      if (this.anomaly.life <= 0) {
        this.anomaly.graphic.destroy();
        this.anomaly = null;
        this.nextAnomalyAt = now + this.randomAnomalyDelay();
      }
    }
  }

  spawnAnomaly(now) {
    const graphic = this.scene.add
      .rectangle(-20, this.height / 2, 2, this.height, COLORS.cyan, 0.16 * this.intensity)
      .setScrollFactor(0)
      .setDepth(DEPTH.ANOMALY);
    this.anomaly = { graphic, life: ATMOSPHERE_CONFIG.anomalyDurationMs };
  }

  /** Applies a settings change (graphics quality, effect intensity). */
  applySettings(settings) {
    this.settings = settings;
    if (!this.created) return;
    if (this.quality === 'low') {
      for (const light of this.emergencyLights) light.glow.setVisible(false);
      if (this.anomaly) {
        this.anomaly.graphic.destroy();
        this.anomaly = null;
      }
    } else {
      for (const light of this.emergencyLights) light.glow.setVisible(true);
    }
  }

  destroy() {
    this.dark?.destroy();
    this.dangerVignette?.destroy();
    this.anomaly?.graphic.destroy();
    for (const light of this.emergencyLights) light.glow.destroy();
    this.emergencyLights = [];
    this.created = false;
  }
}
