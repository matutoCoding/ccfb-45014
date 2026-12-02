// 相机控制:轨道相机(模型/投影机页)与自由相机(观众视角页)
import { lookAt, perspective, mat4Mul, type Vec3, type Mat4 } from './math';

export class OrbitCamera {
  target: Vec3 = [0, 6, 0];
  yaw = 0; pitch = 0.35; dist = 45;
  pos: Vec3 = [0, 0, 0];

  attach(el: HTMLElement) {
    let dragging = false, lx = 0, ly = 0;
    el.addEventListener('pointerdown', e => {
      if ((e.target as HTMLElement).tagName === 'CANVAS') {
        dragging = true; lx = e.clientX; ly = e.clientY;
        el.setPointerCapture(e.pointerId);
      }
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      this.yaw -= (e.clientX - lx) * 0.005;
      this.pitch = Math.min(1.5, Math.max(-0.2, this.pitch + (e.clientY - ly) * 0.005));
      lx = e.clientX; ly = e.clientY;
    });
    el.addEventListener('pointerup', () => (dragging = false));
    el.addEventListener('wheel', e => {
      e.preventDefault();
      this.dist = Math.min(150, Math.max(8, this.dist * (1 + Math.sign(e.deltaY) * 0.1)));
    }, { passive: false });
  }

  viewProj(aspect: number): Mat4 {
    const cp = Math.cos(this.pitch);
    this.pos = [
      this.target[0] + this.dist * cp * Math.sin(this.yaw),
      this.target[1] + this.dist * Math.sin(this.pitch),
      this.target[2] + this.dist * cp * Math.cos(this.yaw),
    ];
    return mat4Mul(perspective(0.9, aspect, 0.5, 500), lookAt(this.pos, this.target));
  }
}

export class FreeCamera {
  pos: Vec3 = [0, 1.7, 40];
  yaw = Math.PI;      // 面向 -Z(门楼在 z=0,广场在 +z,所以默认看向 -z)
  pitch = 0.08;
  private keys = new Set<string>();

  constructor() { this.yaw = Math.PI; }

  attach(el: HTMLElement) {
    let dragging = false, lx = 0, ly = 0;
    el.addEventListener('pointerdown', e => {
      if ((e.target as HTMLElement).tagName === 'CANVAS') {
        dragging = true; lx = e.clientX; ly = e.clientY;
        el.setPointerCapture(e.pointerId);
      }
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      this.yaw -= (e.clientX - lx) * 0.004;
      this.pitch = Math.min(1.4, Math.max(-1.4, this.pitch - (e.clientY - ly) * 0.004));
      lx = e.clientX; ly = e.clientY;
    });
    el.addEventListener('pointerup', () => (dragging = false));
    window.addEventListener('keydown', e => this.keys.add(e.code));
    window.addEventListener('keyup', e => this.keys.delete(e.code));
  }

  update(dt: number) {
    const speed = this.keys.has('ShiftLeft') ? 12 : 4;
    const f: Vec3 = [Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)];
    const r: Vec3 = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)];
    const move = (d: Vec3, s: number) => {
      this.pos = [this.pos[0] + d[0] * s, this.pos[1] + d[1] * s, this.pos[2] + d[2] * s];
    };
    if (this.keys.has('KeyW')) move(f, speed * dt);
    if (this.keys.has('KeyS')) move(f, -speed * dt);
    if (this.keys.has('KeyA')) move(r, -speed * dt);
    if (this.keys.has('KeyD')) move(r, speed * dt);
    if (this.keys.has('KeyQ')) this.pos[1] -= speed * dt;
    if (this.keys.has('KeyE')) this.pos[1] += speed * dt;
    this.pos[1] = Math.max(0.3, this.pos[1]);
  }

  viewProj(aspect: number): Mat4 {
    const f: Vec3 = [Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)];
    const target: Vec3 = [this.pos[0] + f[0], this.pos[1] + f[1], this.pos[2] + f[2]];
    return mat4Mul(perspective(1.1, aspect, 0.3, 500), lookAt(this.pos, target));
  }
}
