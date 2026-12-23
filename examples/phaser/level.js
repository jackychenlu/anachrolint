// Phaser 3 habits in a Phaser 4 project.
import Phaser from 'phaser';

export class Level extends Phaser.Scene {
  create() {
    const hero = this.physics.add.sprite(100, 100, 'hero');
    hero.setTintFill(0xffffff);
    this.add.particles('spark').createEmitter({ speed: 80, follow: hero });

    const trail = this.add.renderTexture(0, 0, 320, 240);
    trail.draw(hero);
  }
}
