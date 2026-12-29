import { Game } from './game';

declare global {
  interface Window {
    __game?: Game;
  }
}

addEventListener('DOMContentLoaded', () => {
  window.__game = new Game(document.getElementById('game') as HTMLCanvasElement, document.getElementById('touch')!);
});
