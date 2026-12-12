// Every texture is drawn on a canvas here, so the project ships no image files.
import * as THREE from 'three';
import { mulberry } from './util.js';

export function ctex(w, h, draw, o = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = o.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (o.repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(o.repeat[0], o.repeat[1]);
  }
  t.anisotropy = 4;
  return t;
}

export function woodTexture(seed = 1, rgb = [62, 40, 26], planks = 5, repeat = [2, 2]) {
  return ctex(256, 256, (g, w, h) => {
    const r = mulberry(seed);
    const ph = h / planks;
    for (let i = 0; i < planks; i++) {
      const s = 0.7 + r() * 0.55;
      g.fillStyle = `rgb(${(rgb[0] * s) | 0},${(rgb[1] * s) | 0},${(rgb[2] * s) | 0})`;
      g.fillRect(0, i * ph, w, ph + 1);
      for (let k = 0; k < 24; k++) {
        g.strokeStyle = `rgba(0,0,0,${0.05 + r() * 0.16})`;
        g.lineWidth = 1;
        const y = i * ph + r() * ph;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 6, w * 0.6, y + (r() - 0.5) * 6, w, y);
        g.stroke();
      }
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(0, i * ph, w, 2);
      g.fillRect(r() * w, i * ph, 2, ph);
      if (r() < 0.6) {
        g.fillStyle = 'rgba(12,6,3,0.6)';
        g.beginPath();
        g.ellipse(r() * w, i * ph + ph * (0.3 + r() * 0.4), 4 + r() * 6, 2 + r() * 3, 0, 0, 7);
        g.fill();
      }
    }
    for (let k = 0; k < 500; k++) {
      g.fillStyle = `rgba(0,0,0,${r() * 0.09})`;
      g.fillRect(r() * w, r() * h, 2 + r() * 7, 2 + r() * 7);
    }
  }, { repeat });
}

export function stoneTexture(repeat = [1, 1]) {
  return ctex(128, 128, (g, w, h) => {
    const r = mulberry(31);
    g.fillStyle = '#2c2925';
    g.fillRect(0, 0, w, h);
    const rows = 4;
    for (let j = 0; j < rows; j++) {
      let x = j % 2 ? -20 : 0;
      while (x < w) {
        const bw = 30 + r() * 26;
        const s = 50 + r() * 38;
        g.fillStyle = `rgb(${s | 0},${(s * 0.95) | 0},${(s * 0.88) | 0})`;
        g.fillRect(x + 2, j * (h / rows) + 2, bw - 3, h / rows - 3);
        x += bw;
      }
    }
    for (let k = 0; k < 600; k++) {
      g.fillStyle = `rgba(0,0,0,${r() * 0.15})`;
      g.fillRect(r() * w, r() * h, 1 + r() * 4, 1 + r() * 4);
    }
    // soot
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, 'rgba(0,0,0,0.25)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  }, { repeat });
}

export function feltTexture() {
  return ctex(512, 512, (g, w, h) => {
    const r = mulberry(7);
    g.fillStyle = '#1b5634';
    g.fillRect(0, 0, w, h);
    const grd = g.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w / 2);
    grd.addColorStop(0, 'rgba(80,150,95,0.3)');
    grd.addColorStop(0.6, 'rgba(0,0,0,0)');
    grd.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${r() * 0.13})` : `rgba(160,220,170,${r() * 0.07})`;
      g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
    }
    g.strokeStyle = 'rgba(225,205,140,0.3)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(w / 2, h / 2, w * 0.365, 0, 7);
    g.stroke();
    g.strokeStyle = 'rgba(225,205,140,0.16)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(w / 2, h / 2, w * 0.35, 0, 7);
    g.stroke();
    // worn patches where elbows and cards have rubbed
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.3;
      const x = w / 2 + Math.cos(a) * w * 0.33;
      const y = h / 2 + Math.sin(a) * h * 0.33;
      const p = g.createRadialGradient(x, y, 2, x, y, 60);
      p.addColorStop(0, 'rgba(150,170,120,0.22)');
      p.addColorStop(1, 'rgba(150,170,120,0)');
      g.fillStyle = p;
      g.beginPath();
      g.arc(x, y, 60, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 8; i++) {
      const x = w * (0.18 + r() * 0.64);
      const y = h * (0.18 + r() * 0.64);
      const rad = 10 + r() * 28;
      const s = g.createRadialGradient(x, y, 1, x, y, rad);
      s.addColorStop(0, 'rgba(8,18,10,0.5)');
      s.addColorStop(1, 'rgba(8,18,10,0)');
      g.fillStyle = s;
      g.beginPath();
      g.arc(x, y, rad, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 3; i++) {
      g.strokeStyle = 'rgba(12,22,10,0.55)';
      g.lineWidth = 2 + r() * 2;
      g.beginPath();
      g.arc(w * (0.25 + r() * 0.5), h * (0.25 + r() * 0.5), 13 + r() * 5, 0, 7);
      g.stroke();
    }
    // an old wine stain
    const sx = w * 0.66, sy = h * 0.6;
    const st = g.createRadialGradient(sx, sy, 2, sx, sy, 34);
    st.addColorStop(0, 'rgba(70,10,20,0.5)');
    st.addColorStop(0.8, 'rgba(70,10,20,0.25)');
    st.addColorStop(1, 'rgba(70,10,20,0)');
    g.fillStyle = st;
    g.beginPath();
    g.ellipse(sx, sy, 34, 24, 0.5, 0, 7);
    g.fill();
  });
}

export function frostTexture() {
  return ctex(256, 256, (g, w, h) => {
    const r = mulberry(99);
    g.clearRect(0, 0, w, h);
    const corners = [[0, 0], [w, 0], [0, h], [w, h], [w / 2, h], [0, h / 2], [w, h / 2]];
    for (const [cx, cy] of corners) {
      for (let i = 0; i < 180; i++) {
        const a = r() * Math.PI * 2;
        const len = 20 + r() * 80;
        g.strokeStyle = `rgba(215,235,255,${0.08 + r() * 0.2})`;
        g.lineWidth = 1 + r() * 1.5;
        g.beginPath();
        g.moveTo(cx, cy);
        const ex = cx + Math.cos(a) * len;
        const ey = cy + Math.sin(a) * len;
        g.lineTo(ex, ey);
        g.stroke();
        // little branches
        for (let b = 0; b < 2; b++) {
          const t = 0.4 + r() * 0.5;
          const bx = cx + (ex - cx) * t;
          const by = cy + (ey - cy) * t;
          const ba = a + (r() < 0.5 ? 0.6 : -0.6);
          g.beginPath();
          g.moveTo(bx, by);
          g.lineTo(bx + Math.cos(ba) * 10, by + Math.sin(ba) * 10);
          g.stroke();
        }
      }
    }
    // a general haze, heavier at the bottom where snow has piled on the sill
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, 'rgba(200,225,255,0.08)');
    grd.addColorStop(0.7, 'rgba(200,225,255,0.12)');
    grd.addColorStop(1, 'rgba(235,245,255,0.75)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

export function skyTexture() {
  return ctex(64, 128, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#5a6a8c');
    grd.addColorStop(0.55, '#9aaac8');
    grd.addColorStop(0.8, '#e8eefc');
    grd.addColorStop(1, '#ffffff');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    // far pines
    g.fillStyle = 'rgba(20,28,40,0.75)';
    for (let i = 0; i < 6; i++) {
      const x = 4 + i * 11 + (i % 2) * 3;
      const top = 70 + ((i * 37) % 22);
      g.beginPath();
      g.moveTo(x, top);
      g.lineTo(x + 7, 112);
      g.lineTo(x - 7, 112);
      g.fill();
    }
  });
}

export function glowTexture() {
  return ctex(64, 64, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.25, 'rgba(255,255,255,0.5)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

export function jumperTexture() {
  return ctex(256, 128, (g, w, h) => {
    g.fillStyle = '#8c1a1c';
    g.fillRect(0, 0, w, h);
    // zigzag bands
    const zig = (y, color, amp) => {
      g.strokeStyle = color;
      g.lineWidth = 5;
      g.beginPath();
      for (let x = 0; x <= w; x += 16) g.lineTo(x, y + ((x / 16) % 2 ? amp : -amp));
      g.stroke();
    };
    g.fillStyle = '#1f6b33';
    g.fillRect(0, 14, w, 20);
    zig(24, '#f0ead8', 6);
    g.fillStyle = '#f0ead8';
    g.fillRect(0, 44, w, 4);
    // a row of blocky trees and reindeer
    for (let i = 0; i < 8; i++) {
      const x = i * 32 + 16;
      if (i % 2 === 0) {
        g.fillStyle = '#2c8a45';
        g.fillRect(x - 2, 54, 4, 4);
        g.fillRect(x - 6, 58, 12, 4);
        g.fillRect(x - 10, 62, 20, 4);
        g.fillRect(x - 14, 66, 28, 4);
        g.fillStyle = '#e8c14a';
        g.fillRect(x - 2, 70, 4, 6);
      } else {
        g.fillStyle = '#f0ead8';
        g.fillRect(x - 8, 60, 14, 8);
        g.fillRect(x + 4, 54, 6, 8);
        g.fillRect(x - 8, 68, 3, 8);
        g.fillRect(x + 3, 68, 3, 8);
        g.fillRect(x + 4, 48, 2, 6);
        g.fillRect(x + 9, 48, 2, 6);
        g.fillStyle = '#ff3030';
        g.fillRect(x + 10, 57, 3, 3);
      }
    }
    g.fillStyle = '#f0ead8';
    g.fillRect(0, 82, w, 4);
    g.fillStyle = '#1f6b33';
    g.fillRect(0, 92, w, 18);
    for (let x = 8; x < w; x += 16) {
      g.fillStyle = '#f0ead8';
      g.fillRect(x - 1, 96, 2, 10);
      g.fillRect(x - 5, 100, 10, 2);
    }
    zig(118, '#e8c14a', 4);
    // knit ribs
    for (let x = 0; x < w; x += 4) {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(x, 0, 1, h);
    }
  }, { repeat: [1, 1] });
}

export function clockTexture() {
  return ctex(128, 128, (g, w, h) => {
    g.fillStyle = '#d9cfae';
    g.beginPath();
    g.arc(w / 2, h / 2, w / 2 - 2, 0, 7);
    g.fill();
    const grd = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(1, 'rgba(60,40,10,0.55)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1c1712';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.save();
      g.translate(w / 2 + Math.sin(a) * 50, h / 2 - Math.cos(a) * 50);
      g.rotate(a);
      g.fillRect(-2, -6, i % 3 === 0 ? 5 : 3, i % 3 === 0 ? 14 : 9);
      g.restore();
    }
    g.strokeStyle = 'rgba(40,30,20,0.6)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(70, 20);
    g.lineTo(84, 52);
    g.lineTo(78, 70);
    g.stroke();
  });
}

export function buttonTexture() {
  return ctex(64, 64, (g, w, h) => {
    g.fillStyle = '#efe6cf';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#a3141c';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(w / 2, h / 2, 25, 0, 7);
    g.stroke();
    g.fillStyle = '#15131a';
    g.font = 'bold 34px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('D', w / 2, h / 2 + 2);
  });
}

function drawSuit(g, suit, cx, cy, s) {
  // s is roughly half the glyph height
  g.beginPath();
  if (suit === 'd') {
    g.moveTo(cx, cy - s);
    g.lineTo(cx + s * 0.72, cy);
    g.lineTo(cx, cy + s);
    g.lineTo(cx - s * 0.72, cy);
    g.closePath();
    g.fill();
  } else if (suit === 'h') {
    g.moveTo(cx, cy + s);
    g.bezierCurveTo(cx - s * 1.5, cy - s * 0.1, cx - s * 0.75, cy - s * 1.25, cx, cy - s * 0.45);
    g.bezierCurveTo(cx + s * 0.75, cy - s * 1.25, cx + s * 1.5, cy - s * 0.1, cx, cy + s);
    g.fill();
  } else if (suit === 's') {
    g.moveTo(cx, cy - s);
    g.bezierCurveTo(cx + s * 1.5, cy + s * 0.1, cx + s * 0.8, cy + s * 1.05, cx + s * 0.08, cy + s * 0.45);
    g.lineTo(cx + s * 0.32, cy + s);
    g.lineTo(cx - s * 0.32, cy + s);
    g.lineTo(cx - s * 0.08, cy + s * 0.45);
    g.bezierCurveTo(cx - s * 0.8, cy + s * 1.05, cx - s * 1.5, cy + s * 0.1, cx, cy - s);
    g.fill();
  } else {
    const r = s * 0.42;
    g.arc(cx, cy - s * 0.5, r, 0, 7);
    g.fill();
    g.beginPath();
    g.arc(cx - s * 0.48, cy + s * 0.18, r, 0, 7);
    g.fill();
    g.beginPath();
    g.arc(cx + s * 0.48, cy + s * 0.18, r, 0, 7);
    g.fill();
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + s * 0.3, cy + s);
    g.lineTo(cx - s * 0.3, cy + s);
    g.closePath();
    g.fill();
  }
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// The rank and suit sit side by side and are drawn tall, because a card lying on
// the table is seen at a shallow angle and gets squashed back to normal.
export function cardFaceTexture(code) {
  const rankChar = String(code[0] || '?').toUpperCase();
  const rank = rankChar === 'T' ? '10' : rankChar;
  const suit = String(code[1] || 's').toLowerCase();
  const red = suit === 'h' || suit === 'd';
  return ctex(128, 180, (g, w, h) => {
    g.fillStyle = '#0d0b0a';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f1e8d0';
    roundRect(g, 2, 2, w - 4, h - 4, 12);
    g.fill();
    g.strokeStyle = '#b3a074';
    g.lineWidth = 3;
    roundRect(g, 3.5, 3.5, w - 7, h - 7, 11);
    g.stroke();
    g.fillStyle = red ? '#b80f1a' : '#121016';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.translate(w * 0.29, h * 0.5);
    g.scale(rank === '10' ? 0.6 : 1, 1.9);
    g.font = 'bold 64px Georgia, "Times New Roman", serif';
    g.fillText(rank, 0, 4);
    g.restore();
    g.save();
    g.translate(w * 0.73, h * 0.5);
    g.scale(1, 1.75);
    drawSuit(g, suit, 0, 0, 27);
    g.restore();
  });
}

export function cardBackTexture() {
  return ctex(128, 180, (g, w, h) => {
    g.fillStyle = '#0d0b0a';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#5c0f14';
    roundRect(g, 2, 2, w - 4, h - 4, 12);
    g.fill();
    g.strokeStyle = '#c9a54a';
    g.lineWidth = 4;
    roundRect(g, 9, 9, w - 18, h - 18, 8);
    g.stroke();
    g.save();
    roundRect(g, 13, 13, w - 26, h - 26, 6);
    g.clip();
    g.fillStyle = '#123524';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(201,165,74,0.55)';
    g.lineWidth = 2;
    for (let i = -h; i < w + h; i += 18) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + h, h);
      g.stroke();
      g.beginPath();
      g.moveTo(i + h, 0);
      g.lineTo(i, h);
      g.stroke();
    }
    g.restore();
    // snowflake in the middle
    g.fillStyle = '#5c0f14';
    g.beginPath();
    g.arc(w / 2, h / 2, 27, 0, 7);
    g.fill();
    g.strokeStyle = '#e8d9a8';
    g.lineWidth = 4;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI;
      g.beginPath();
      g.moveTo(w / 2 - Math.cos(a) * 21, h / 2 - Math.sin(a) * 21);
      g.lineTo(w / 2 + Math.cos(a) * 21, h / 2 + Math.sin(a) * 21);
      g.stroke();
    }
  });
}
