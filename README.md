# Phobos

A dark 3D third-person shooter for the browser. One space ranger stands on a small, cratered rock about 33 m across and fights endless waves of aliens; as you run, the whole world turns under your feet.

## Inspiration

An original homage to Wah-Software / RedLynx's freeware top-down shooters *Alien Phobia* (1997), *Phobia II* (1998) and *Phobia III: Edge of Humanity* (2002). It uses none of their assets.

## Controls

| Action | Keyboard + mouse | Gamepad | Touch |
| --- | --- | --- | --- |
| Move | WASD | Left stick | Left thumb |
| Turn | Mouse (click to capture), or Q/E and left/right arrows | Right stick | Right thumb drag |
| Fire | Left mouse, F or Ctrl | RT / A | Hold right thumb |
| Dash | Space, Shift or right mouse | LT / B | DASH button |
| Switch weapon | 1-6 or wheel | LB / RB | Weapon button |
| Pause | Esc / P | Start | Pause button |
| Mute | M | | Sound toggle in menus |

## Features

- **Aliens:** Crawler, Skitter, Spitter, Bloater, Brute, and the Matriarch boss.
- **Weapons:** Pulse Rifle (unlimited ammo), Scatter Gun, Minigun, Flamethrower, Grenade Launcher, Orbital Lance.
- **Power-ups:** Medkit, Shield, Sentry gun, Explosive rounds, Overdrive, Boosters, Shockwave.
- **Day and night:** the rock turns once every three and a half minutes. Days are bright; at night there is little but your torch, the glow of alien eyes, and whatever you set on fire.
- Combo multiplier, radar, ranks and a locally saved best score.

## Development

```sh
npm install
npm run dev       # dev server
npm test          # unit tests
npm run test:e2e  # builds, then plays the game in headless Chromium via the autoplay bot
npm run build     # type-check and build into dist/
npm run preview   # serve the build
```

For testing, the URL accepts `?autoplay` (a bot plays), `?wave=N` (start at wave N) and `?god` (invulnerable), in any combination.

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds and publishes to GitHub Pages. In the repository settings, set **Pages → Source** to **GitHub Actions**.

The build is an installable, offline-capable PWA. It could also be wrapped with Capacitor (app stores) or Tauri (desktop).
