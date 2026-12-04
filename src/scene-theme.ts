export type SceneTheme = 'dark' | 'beige';
let theme: SceneTheme = 'dark';
const colors = new Map<string, string>();
// Read the same season as the page before any scene or thumbnail caches are populated.
export const christmasScene =
  typeof document !== 'undefined' && document.documentElement?.dataset?.season === 'christmas';
const christmasPaint: Record<string, [string, string]> = {
  '#070a0e': ['#101e18', '#f1f0e5'],
  '#142027': ['#1e352b', '#dbe4d6'],
  '#10232f': ['#294b39', '#d7e3d1'],
  '#64f4e0': ['#efdba6', '#785b2b'],
  '#b5edeb': ['#efdba6', '#785b2b'],
  '#ffd184': ['#e3817f', '#923e4d'],
  '#2d6077': ['#756748', '#af9f79'],
  '#e8fbff': ['#fff1cc', '#785b2b'],
};

export const getSceneTheme = () => theme;
export function setSceneTheme(next: SceneTheme) {
  if (theme !== next) colors.clear();
  theme = next;
}
export const sceneGlow = (blur: number) => (theme === 'beige' ? 0 : blur);

export function pinColor(color: string) {
  if (christmasScene && (color === '#64f4e0' || color === '#59eada')) return theme === 'beige' ? '#395d47' : '#c6e8cd';
  return sceneColor(color);
}

// Convert drawing colors only; saved maps and physics shapes keep their original colors.
// Cache the palette so live rotors and trains do not repeat color conversion each frame.
export function sceneColor(color: string): string {
  if (theme === 'dark' && !christmasScene) return color;
  const cached = colors.get(color);
  if (cached) return cached;
  if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) return color;
  let hex = color.slice(1);
  if (hex.length <= 4) hex = [...hex].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const alpha = hex.slice(6),
    max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    delta = max - min;
  if (christmasScene) {
    const paint = christmasPaint['#' + hex.slice(0, 6).toLowerCase()];
    let seasonal = paint?.[theme === 'dark' ? 0 : 1];
    // Tint cool, dark course materials while retaining the lightness of their painted gradients.
    if (!seasonal && theme === 'dark' && max < 0.36 && b > r && g >= r) {
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) * 255;
      seasonal =
        '#' +
        [0.78, 1.25, 0.95]
          .map((v) =>
            Math.round(luma * v)
              .toString(16)
              .padStart(2, '0')
          )
          .join('');
    }
    if (seasonal || theme === 'dark') {
      const mapped = seasonal ? seasonal + alpha : color;
      if (colors.size >= 4096) colors.clear();
      colors.set(color, mapped);
      return mapped;
    }
  }
  const sourceLight = (max + min) / 2,
    accent = sourceLight >= 0.5 && delta >= 0.08;
  const sourceHue =
    delta === 0
      ? 0
      : ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
  const [hue, saturation] =
    delta < 0.08
      ? [35, 0.26]
      : sourceHue < 35 || sourceHue >= 330
        ? [18, 0.36]
        : sourceHue < 80
          ? [36, 0.44]
          : sourceHue < 195
            ? [83, 0.25]
            : accent && sourceHue < 245
              ? [210, 0.18]
              : accent && sourceHue < 290
                ? [295, 0.18]
                : sourceHue < 265
                  ? [33, 0.24]
                  : [12, 0.28];
  const light = Math.max(accent ? 0.34 : 0.26, 0.94 - sourceLight);
  const amplitude = saturation * Math.min(light, 1 - light);
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return Math.round(255 * (light - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      .toString(16)
      .padStart(2, '0');
  };
  // Translucent near-black strokes are shadows, not opaque background surfaces.
  const mapped = alpha && max < 0.07 ? '#654b31' + alpha : '#' + channel(0) + channel(8) + channel(4) + alpha;
  if (colors.size >= 4096) colors.clear();
  colors.set(color, mapped);
  return mapped;
}
