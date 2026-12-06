export type ResultCard = {
  title: string;
  mode: string;
  report: string;
  headline: [string, string];
  outcome: string;
  score: [string, string];
  stats: [string, string][];
  best: string;
  breakdown: string;
  scoring: [string, string][];
  cause?: string;
  evolved?: string;
  totalDamage: string;
};

const colors: Record<string, string> = { clear: "#8de8a6", failed: "#ff725f", retired: "#ffc56b" };
export const renderResultPng = (data: ResultCard): Promise<Blob | null> => new Promise(resolve => {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1200; canvas.height = 840;
    const c = canvas.getContext("2d");
    if (!c) return resolve(null);
    const accent = colors[data.outcome] ?? colors.retired;
    const bg = c.createLinearGradient(0, 0, 1200, 840);
    bg.addColorStop(0, "#111c1b"); bg.addColorStop(1, "#07090a");
    c.fillStyle = bg; c.fillRect(0, 0, 1200, 840);
    c.strokeStyle = "#26372e"; c.lineWidth = 1;
    for (let x = 0; x < 1200; x += 48) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 840); c.stroke(); }
    for (let y = 0; y < 840; y += 48) { c.beginPath(); c.moveTo(0, y); c.lineTo(1200, y); c.stroke(); }
    c.fillStyle = "#0d1515"; c.fillRect(40, 35, 1120, 770);
    c.strokeStyle = "#956a39"; c.lineWidth = 2; c.strokeRect(40, 35, 1120, 770);
    c.fillStyle = accent; c.fillRect(40, 35, 1120, 5);
    const label = (v: string, x: number, y: number, width: number, start: number, fill: string, align: CanvasTextAlign = "left") => {
      c.fillStyle = fill; c.textAlign = align;
      let px = start;
      const set = () => { c.font = `700 ${px}px "Chakra Petch","Noto Sans CJK JP","Noto Sans Thai",system-ui,sans-serif`; };
      set();
      while (px > 17 && c.measureText(v).width > width) { px--; set(); }
      c.fillText(v, x, y, width);
    };
    const light = "#fff1d0", muted = "#e4c996";
    // Same sigil paths as the game's neon-siege-sigil.svg; no CDN or image request.
    c.save();
    c.translate(76, 56); c.scale(0.35, 0.35);
    const circle = (radius: number, fill: string, stroke: string, width: number) => {
      c.beginPath(); c.arc(80, 80, radius, 0, Math.PI * 2);
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
    };
    circle(68, "#071315", "#ffad26", 5);
    c.setLineDash([7, 8]); circle(54, "", "#20d4d8", 3); c.setLineDash([]);
    const core = new Path2D("M80 27L104 55L96 101L80 128L64 101L56 55Z");
    c.fillStyle = "#123f45"; c.fill(core); c.strokeStyle = "#afff6d"; c.lineWidth = 4; c.stroke(core);
    c.strokeStyle = "#ffad26"; c.stroke(new Path2D("M80 43V117M43 80H117"));
    circle(9, "#ffad26", "", 0);
    c.restore();
    label(data.title, 148, 103, 504, 38, light);
    label(data.mode, 1120, 104, 418, 31, muted, "right");
    label(data.report, 78, 156, 480, 24, accent);
    label(data.headline[0], 76, 241, 495, 70, light);
    label(data.headline[1], 76, 326, 495, 78, accent);
    c.fillStyle = "#161e1a"; c.fillRect(590, 132, 530, 208);
    c.strokeStyle = "#8c6b40"; c.strokeRect(590, 132, 530, 208);
    label(data.score[0], 619, 182, 464, 27, muted);
    label(data.score[1], 1091, 271, 472, 76, light, "right");
    label(data.best, 1091, 316, 470, 25, muted, "right");
    const sw = 260;
    data.stats.forEach(([name, val], idx) => {
      const x = 78 + idx % 4 * sw, y = 362 + Math.floor(idx / 4) * 76;
      c.fillStyle = "#111a19"; c.fillRect(x, y, sw - 9, 69);
      c.strokeStyle = "#5f4b30"; c.strokeRect(x, y, sw - 9, 69);
      label(name, x + 12, y + 23, sw - 33, 21, muted);
      label(val, x + 12, y + 55, sw - 33, 29, light);
    });
    label(data.breakdown, 78, 553, 1042, 26, "#ffc56b");
    data.scoring.forEach(([name, val], i) => {
      const x = 78 + (i >= 3 ? 528 : 0), y = 600 + (i >= 3 ? i - 3 : i) * 37;
      label(name, x, y, 330, 22, muted);
      label(val, x + 508, y, 165, 24, i >= 3 ? "#ff9bb1" : "#a6f1b6", "right");
    });
    label(data.totalDamage, 1120, 680, 520, 21, muted, "right");
    c.strokeStyle = "#654f37"; c.beginPath(); c.moveTo(78, 702); c.lineTo(1120, 702); c.stroke();
    if (data.cause) label(data.cause, 78, 741, 1042, 26, accent);
    if (data.evolved) label(data.evolved, 78, 779, 1042, 22, light);
    canvas.toBlob(blob => resolve(blob), "image/png");
  } catch { resolve(null); }
});
