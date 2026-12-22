// Hospital interior dressing: framed health posters and top-doctor boards on
// every blank wall, high coloured department friezes, overhead cross beams,
// spinning ceiling fans and coloured LED/point lighting. It also clears the
// benches that used to sit in the middle of the central walkway.
import * as THREE from 'three';

const FONT = '"Segoe UI", "Trebuchet MS", Arial, sans-serif';
const WALL_GAP = 0.045;

const DOCTORS = [
  { img: 'doctor_1.webp', name: 'Dr. Arjun Rao', dept: 'Cardiology', color: '#1d4ed8' },
  { img: 'doctor_2.webp', name: 'Dr. Meera Nair', dept: 'Neurology', color: '#7c3aed' },
  { img: 'doctor_3.webp', name: 'Dr. Vikram Shah', dept: 'Orthopaedics', color: '#b45309' },
  { img: 'doctor_4.webp', name: 'Dr. Priya Menon', dept: 'Paediatrics', color: '#db2777' },
  { img: 'doctor_5.webp', name: 'Dr. Rahul Verma', dept: 'General Medicine', color: '#0f766e' },
  { img: 'doctor_6.webp', name: 'Dr. Kavya Iyer', dept: 'Dermatology', color: '#be185d' },
  { img: 'doctor_7.webp', name: 'Dr. Sanjay Kulkarni', dept: 'ENT', color: '#0369a1' },
  { img: 'doctor_8.webp', name: 'Dr. Ananya Das', dept: 'Ophthalmology', color: '#15803d' },
];

const DISEASES = [
  { code: 'GM', dept: 'General Medicine', title: 'Fever & Diabetes', color: '#0f766e',
    symptoms: ['High temperature, chills or sweating', 'Constant thirst and tiredness', 'Frequent urination or blurred vision'],
    care: 'A nurse checks temperature and blood sugar. The doctor orders blood tests and starts safe medicine.' },
  { code: 'CARD', dept: 'Cardiology', title: 'High Blood Pressure', color: '#1d4ed8',
    symptoms: ['Headache or dizziness', 'Chest tightness or shortness of breath', 'Nose bleeds or irregular heartbeat'],
    care: 'Blood pressure and an ECG are checked. The doctor advises diet, exercise and daily tablets.' },
  { code: 'DERM', dept: 'Dermatology', title: 'Skin Allergy & Rash', color: '#be185d',
    symptoms: ['Itching, redness or small bumps', 'Dry or peeling skin patches', 'Swelling after a new soap or food'],
    care: 'The doctor checks the skin and asks about triggers. A cream and allergy tablet are given.' },
  { code: 'OPHT', dept: 'Ophthalmology', title: 'Eye Strain & Cataract', color: '#15803d',
    symptoms: ['Blurred or cloudy vision', 'Eye pain, watering or redness', 'Trouble reading or seeing at night'],
    care: 'An eye chart and torch test are done. The doctor gives glasses or plans a simple eye procedure.' },
  { code: 'ORTH', dept: 'Orthopaedics', title: 'Fracture & Back Pain', color: '#b45309',
    symptoms: ['Pain after a fall or injury', 'Swelling or inability to move a limb', 'Long-lasting back or joint pain'],
    care: 'The limb is examined and an X-ray is ordered. A plaster cast or physiotherapy is arranged.' },
  { code: 'PAED', dept: 'Paediatrics', title: 'Child Fever', color: '#db2777',
    symptoms: ['Warm forehead, poor feeding', 'Cough, cold or loose motion', 'Crying, low energy or vomiting'],
    care: 'A child nurse checks weight and temperature. The doctor gives syrup medicine and home-care advice.' },
  { code: 'NEURO', dept: 'Neurology', title: 'Migraine & Stroke', color: '#7c3aed',
    symptoms: ['Severe headache with light or sound', 'Weak face, arm or slurred speech', 'Sudden dizziness or memory loss'],
    care: 'A nerve test is done. Sudden weakness is treated as an emergency - the doctor acts at once.' },
  { code: 'ENT', dept: 'ENT', title: 'Ear Pain & Sinus', color: '#0369a1',
    symptoms: ['Ear ache or ringing sound', 'Blocked nose or face pressure', 'Sore throat or hearing loss'],
    care: 'Ear and throat examination is done. Drops, steam or nasal spray are given as needed.' },
  { code: 'PHAR', dept: 'Pharmacy', title: 'Safe Medicine Use', color: '#047857',
    symptoms: ['Do not share prescription tablets', 'Check expiry date and dose', 'Tell staff about allergies'],
    care: 'A pharmacist explains when and how to take each medicine. Ask for a free dose chart.' },
  { code: 'PATH', dept: 'Pathology Laboratory', title: 'Blood Test & Reports', color: '#9333ea',
    symptoms: ['Come with your doctor request slip', 'No food for 8 hours if asked', 'Tell the nurse about medicines'],
    care: 'A small blood sample is taken. Reports are ready the same day at the lab counter.' },
  { code: 'BILL', dept: 'Billing & Insurance', title: 'Billing & Insurance', color: '#c2410c',
    symptoms: ['Keep your card and ID ready', 'Ask for an itemised bill', 'Check insurance cover before tests'],
    care: 'The desk explains charges, insurance approval and payment options in simple words.' },
  { code: 'IMAG', dept: 'Imaging', title: 'X-ray & Ultrasound', color: '#0e7490',
    symptoms: ['Remove metal jewellery and belt', 'Tell staff if you may be pregnant', 'Cover tests take about 15 minutes'],
    care: 'A radiographer positions you for a safe scan. The doctor reads the image and explains the result.' },
];

const HEALTH = [
  { title: 'Hand Hygiene', color: '#0891b2',
    symptoms: ['Wash before and after patient contact', 'Use soap and water for 20 seconds', 'Cover coughs and sneezes with elbow'],
    care: 'Clean hands stop infection from spreading in the hospital.' },
  { title: 'Emergency Signs', color: '#dc2626',
    symptoms: ['Chest pain or trouble breathing', 'Weak face, arm or slurred speech', 'Heavy bleeding or fits'],
    care: 'Tell the nearest nurse or doctor at once. Do not wait in a queue.' },
  { title: 'Fall Prevention', color: '#d97706',
    symptoms: ['Call staff before getting up', 'Wear slippers with a firm grip', 'Keep the floor dry and clear'],
    care: 'Nurses assist you to the toilet and check your bed rails.' },
  { title: 'Healthy Diet', color: '#16a34a',
    symptoms: ['Eat fruit, salad and whole grains', 'Use less sugar and salt', 'Drink clean water during the day'],
    care: 'A balanced diet keeps sugar, pressure and weight safe.' },
  { title: 'Child Care', color: '#db2777',
    symptoms: ['Keep vaccines up to date', 'Wash hands before feeding', 'Give fluids when fever starts'],
    care: 'Bring your child for a check-up if fever lasts more than two days.' },
  { title: 'Patient Rights', color: '#4f46e5',
    symptoms: ['Ask about your illness and tests', 'Get a clear treatment plan', 'Keep your reports and bills safe'],
    care: 'Our staff respect your privacy and answer your questions.' },
];

const BANNERS = [
  { text: 'SM SMART HOSPITAL  •  TOP DOCTORS  •  HEALTH AWARENESS', a: '#0b4f6c', b: '#0e9aa7' },
  { text: 'PATIENT CARE  •  CLINICAL EXCELLENCE  •  DIAGNOSTICS & PHARMACY', a: '#123c69', b: '#1f6feb' },
  { text: 'GENERAL MEDICINE  •  FEVER  •  DIABETES  •  HEALTH CHECKS', a: '#0f766e', b: '#14b8a6' },
  { text: 'CARDIOLOGY  •  HEART CARE  •  BLOOD PRESSURE  •  ECG', a: '#1e3a8a', b: '#3b82f6' },
  { text: 'DERMATOLOGY  •  SKIN ALLERGY  •  RASH  •  ITCHING', a: '#9d174d', b: '#ec4899' },
  { text: 'OPHTHALMOLOGY  •  EYE CHECK  •  CATARACT  •  VISION CARE', a: '#166534', b: '#22c55e' },
  { text: 'ORTHOPAEDICS  •  BONE & JOINT  •  FRACTURE  •  BACK PAIN', a: '#92400e', b: '#f59e0b' },
  { text: 'PAEDIATRICS  •  CHILD HEALTH  •  VACCINATION  •  CHILD CARE', a: '#9d174d', b: '#f472b6' },
  { text: 'NEUROLOGY  •  BRAIN & NERVES  •  MIGRAINE  •  STROKE CARE', a: '#5b21b6', b: '#a78bfa' },
  { text: 'ENT  •  EAR  •  NOSE  •  THROAT  •  HEARING CARE', a: '#075985', b: '#38bdf8' },
  { text: 'PHARMACY  •  SAFE MEDICINE  •  DOSE GUIDE  •  REFILLS', a: '#065f46', b: '#34d399' },
  { text: 'PATHOLOGY LABORATORY  •  BLOOD TEST  •  SAME-DAY REPORTS', a: '#6b21a8', b: '#c084fc' },
  { text: 'BILLING  •  INSURANCE  •  CASH DESK  •  ITEMISED BILL', a: '#9a3412', b: '#fb923c' },
  { text: 'IMAGING  •  X-RAY  •  ULTRASOUND  •  CT SCAN', a: '#155e75', b: '#22d3ee' },
  { text: 'BONE & JOINT CARE  •  PHYSIOTHERAPY  •  SAFE MOBILITY', a: '#92400e', b: '#fbbf24' },
  { text: 'CHILD CARE  •  GROWTH CHECK  •  IMMUNISATION  •  NUTRITION', a: '#9d174d', b: '#f9a8d4' },
  { text: 'BRAIN & NERVE CARE  •  MIGRAINE CLINIC  •  STROKE HELP', a: '#5b21b6', b: '#c4b5fd' },
  { text: 'EAR, NOSE & THROAT  •  SINUS  •  HEARING  •  SPEECH', a: '#075985', b: '#7dd3fc' },
];

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width <= maxWidth || !line) line = test;
    else { lines.push(line); line = w; }
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

function makeTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function shade(hex, f) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * f)));
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}

function drawMedicalCross(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  roundRect(ctx, x - s * 0.18, y - s * 0.5, s * 0.36, s, s * 0.08); ctx.fill();
  roundRect(ctx, x - s * 0.5, y - s * 0.18, s, s * 0.36, s * 0.08); ctx.fill();
}

function drawDoctorPoster(ctx, w, h, doc, img) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f8fcff'); g.addColorStop(1, '#dceef5');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // top band
  ctx.fillStyle = doc.color; ctx.fillRect(0, 0, w, 112);
  const bg = ctx.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, 'rgba(255,255,255,0.18)'); bg.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, 112);
  drawMedicalCross(ctx, 54, 56, 40, '#ffffff');
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 34px ' + FONT; ctx.fillText('TOP DOCTORS', 92, 60);
  ctx.font = '600 17px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText('SM SMART HOSPITAL  •  SPECIALIST TEAM', 92, 88);

  // portrait card
  ctx.save();
  ctx.shadowColor = 'rgba(15,40,60,0.20)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#ffffff'; roundRect(ctx, 86, 132, w - 172, 342, 26); ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, 86, 132, w - 172, 342, 26); ctx.clip();
  const pg = ctx.createLinearGradient(0, 132, 0, 474);
  pg.addColorStop(0, shade(doc.color, 1.45)); pg.addColorStop(1, '#e9f4f8');
  ctx.fillStyle = pg; ctx.fillRect(86, 132, w - 172, 342);
  if (img && img.complete && img.naturalWidth) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const boxW = w - 210, boxH = 320;
    const sc = Math.min(boxW / iw, boxH / ih);
    const dw = iw * sc, dh = ih * sc;
    ctx.drawImage(img, (w - dw) / 2, 132 + (342 - dh) / 2 + 8, dw, dh);
  } else {
    ctx.fillStyle = shade(doc.color, 0.9);
    ctx.beginPath(); ctx.arc(w / 2, 252, 66, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(w / 2, 326, 104, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // name plate
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f2a3a'; ctx.font = 'bold 38px ' + FONT;
  ctx.fillText(doc.name, w / 2, 520);
  ctx.fillStyle = doc.color; ctx.font = 'bold 25px ' + FONT;
  ctx.fillText(doc.dept, w / 2, 558);
  ctx.fillStyle = '#395665'; ctx.font = '600 18px ' + FONT;
  ctx.fillText('Top specialist  •  Book at reception', w / 2, 596);
  ctx.fillStyle = doc.color;
  roundRect(ctx, w / 2 - 58, 606, 116, 6, 3); ctx.fill();
}

function drawDiseasePoster(ctx, w, h, d) {
  ctx.fillStyle = '#f7fbfc'; ctx.fillRect(0, 0, w, h);
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, d.color); hg.addColorStop(1, shade(d.color, 1.35));
  ctx.fillStyle = hg; ctx.fillRect(0, 0, w, 124);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.arc(w - 46, 6, 92, 0, Math.PI * 2); ctx.fill();
  drawMedicalCross(ctx, w - 64, 56, 46, 'rgba(255,255,255,0.92)');
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = 'bold 20px ' + FONT; ctx.textAlign = 'left';
  roundRect(ctx, 26, 20, 58, 34, 17); ctx.fill();
  ctx.fillStyle = d.color; ctx.font = 'bold 20px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText(d.code, 55, 45);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff';
  ctx.font = '600 20px ' + FONT; ctx.fillText(d.dept, 98, 44);
  ctx.font = 'bold 35px ' + FONT;
  const titleLines = wrapLines(ctx, d.title, w - 130, 2);
  titleLines.forEach((ln, i) => ctx.fillText(ln, 26, 86 + i * 34));

  // symptoms
  ctx.fillStyle = d.color; ctx.font = 'bold 22px ' + FONT;
  ctx.fillText('SYMPTOMS', 28, 166);
  ctx.fillStyle = shade(d.color, 0.55); ctx.fillRect(28, 178, w - 56, 3);
  ctx.fillStyle = '#1c3442'; ctx.font = '600 20px ' + FONT;
  let y = 210;
  d.symptoms.forEach((s) => {
    ctx.fillStyle = d.color; ctx.beginPath(); ctx.arc(36, y - 7, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1c3442';
    wrapLines(ctx, s, w - 86, 2).forEach((ln) => { ctx.fillText(ln, 52, y); y += 25; });
    y += 6;
  });

  // what happens
  y = Math.max(y + 8, 390);
  ctx.fillStyle = d.color; ctx.font = 'bold 22px ' + FONT;
  ctx.fillText('WHAT HAPPENS', 28, y);
  ctx.fillStyle = shade(d.color, 0.55); ctx.fillRect(28, y + 12, w - 56, 3);
  ctx.fillStyle = '#26404d'; ctx.font = '600 20px ' + FONT;
  y += 42;
  wrapLines(ctx, d.care, w - 56, 5).forEach((ln) => { ctx.fillText(ln, 28, y); y += 26; });

  // footer
  ctx.fillStyle = shade(d.color, 1.5); ctx.fillRect(0, h - 44, w, 44);
  ctx.fillStyle = d.color; ctx.font = 'bold 19px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText('ASK OUR STAFF AT RECEPTION  •  SM SMART HOSPITAL', w / 2, h - 15);
}

function drawHealthPoster(ctx, w, h, p) {
  ctx.fillStyle = '#f8fbfc'; ctx.fillRect(0, 0, w, h);
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, p.color); hg.addColorStop(1, shade(p.color, 1.35));
  ctx.fillStyle = hg; ctx.fillRect(0, 0, w, 118);
  drawMedicalCross(ctx, 52, 54, 42, '#ffffff');
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.font = 'bold 34px ' + FONT;
  ctx.fillText('HEALTH GUIDE', 88, 54);
  ctx.font = '600 18px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText('SM SMART HOSPITAL', 88, 82);
  ctx.fillStyle = '#0f2a3a'; ctx.font = 'bold 32px ' + FONT;
  ctx.fillText(p.title, 26, 164);
  ctx.fillStyle = p.color; ctx.fillRect(26, 176, w - 52, 3);
  ctx.fillStyle = '#1c3442'; ctx.font = '600 20px ' + FONT;
  let y = 216;
  p.symptoms.forEach((s) => {
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(34, y - 7, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1c3442';
    wrapLines(ctx, s, w - 82, 2).forEach((ln) => { ctx.fillText(ln, 50, y); y += 25; });
    y += 6;
  });
  y = Math.max(y + 12, 376);
  ctx.fillStyle = p.color; ctx.font = 'bold 21px ' + FONT; ctx.fillText('WHAT TO DO', 26, y);
  ctx.fillStyle = p.color; ctx.fillRect(26, y + 11, w - 52, 3);
  ctx.fillStyle = '#26404d'; ctx.font = '600 20px ' + FONT;
  y += 40;
  wrapLines(ctx, p.care, w - 52, 5).forEach((ln) => { ctx.fillText(ln, 26, y); y += 26; });
  ctx.fillStyle = shade(p.color, 1.5); ctx.fillRect(0, h - 42, w, 42);
  ctx.fillStyle = p.color; ctx.font = 'bold 19px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText('PROTECT YOUR HEALTH  •  ASK OUR STAFF', w / 2, h - 14);
}

function makeBannerTexture(text, a, b) {
  return makeTexture(1024, 96, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, a); g.addColorStop(0.5, b); g.addColorStop(1, a);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, h - 12, w, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fillRect(0, 8, w, 4);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 38px ' + FONT;
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export class HospitalDecor {
  constructor(scene, env, renderer) {
    this.scene = scene;
    this.env = env;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'HOSPITAL_DECOR';
    this.fans = [];
    this.lightStrips = [];
    this.pointLights = [];
    this.posters = [];
    this.removedFurniture = 0;
    this.ready = false;
  }

  async init() {
    this.removeWalkwayFurniture();
    await this._buildWallArt();
    this._buildBanners();
    this._buildCeilingAndLights();
    this.scene.add(this.group);
    this.ready = true;
    console.log('[HospitalDecor] Wall art, banners, lights and ' + this.fans.length + ' fans ready');
  }

  // Remove benches from the middle of the central spine and corridor B so the
  // walking path to every department stays clear.
  removeWalkwayFurniture() {
    const re = /PUB_Bench_(Spine|CorridorB)/i;
    let hidden = 0;
    this.scene.traverse((o) => {
      if (o.name && re.test(o.name)) { o.visible = false; hidden++; }
    });
    const before = (this.env.boxes || []).length;
    this.env.boxes = (this.env.boxes || []).filter((b) => !(b && re.test(b.name || '')));
    this.removedFurniture = hidden + (before - this.env.boxes.length);
    window.__game && (window.__game.decorRemoved = this.removedFurniture);
  }

  _boardMat(tex, glow = 0.22) {
    return new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.58, metalness: 0.02,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow,
    });
  }

  _addBoard(x, y, z, rotY, tex, w = 1.24, h = 1.55, frameColor = 0x263238) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    const back = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.06),
      new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.42, metalness: 0.45 })
    );
    back.castShadow = false; back.receiveShadow = false;
    g.add(back);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this._boardMat(tex));
    front.position.z = 0.034;
    g.add(front);
    // thin gold inner edge
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xd8b56a, roughness: 0.3, metalness: 0.8 })
    );
    edge.position.z = 0.026;
    g.add(edge);
    this.group.add(g);
    this.posters.push(g);
  }

  _addBanner(x, y, z, rotY, tex, w, h = 0.44) {
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.5, metalness: 0.05,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    this.group.add(m);
    // slim glowing rail under each frieze
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.035, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x5fd8ff, emissiveIntensity: 1.8, roughness: 0.4 })
    );
    rail.position.set(
      x + Math.sin(rotY) * 0.04,
      y - h / 2 - 0.045,
      z + Math.cos(rotY) * 0.04
    );
    rail.rotation.y = rotY;
    this.group.add(rail);
  }

  async _buildWallArt() {
    const imgs = await Promise.all(DOCTORS.map((d) => loadImage('/static/img/doctors/' + d.img)));
    const docTex = DOCTORS.map((d, i) => makeTexture(512, 640, (ctx, w, h) => drawDoctorPoster(ctx, w, h, d, imgs[i])));
    const disTex = DISEASES.map((d) => makeTexture(512, 640, (ctx, w, h) => drawDiseasePoster(ctx, w, h, d)));
    const healthTex = HEALTH.map((p) => makeTexture(512, 640, (ctx, w, h) => drawHealthPoster(ctx, w, h, p)));
    this._tex = { docs: docTex, diseases: disTex, health: healthTex };

    const B = (x, z, rotY, tex, y = 2.04, w = 1.24, h = 1.55) => {
      const nx = Math.sin(rotY) * WALL_GAP, nz = Math.cos(rotY) * WALL_GAP;
      this._addBoard(x + nx, y, z + nz, rotY, tex, w, h);
    };

    // ---- Lobby north wall (z = 9.1, faces the entrance/lobby, +Z) ----
    B(-31.0, 9.1, 0, docTex[0]);
    B(-26.8, 9.1, 0, docTex[1]);
    B(-22.4, 9.1, 0, docTex[2]);
    B(-15.5, 9.1, 0, docTex[3]);
    B(-12.5, 9.1, 0, docTex[4]);
    B(5.5, 9.1, 0, docTex[5]);
    B(8.5, 9.1, 0, docTex[6]);
    B(12.0, 9.1, 0, healthTex[0]);
    B(16.0, 9.1, 0, healthTex[1]);
    B(21.5, 9.1, 0, docTex[7]);
    B(25.5, 9.1, 0, healthTex[2]);
    B(29.5, 9.1, 0, disTex[11]);

    // ---- Corridor B south wall (z = -1.1, faces -Z) : department posters ----
    const southB = { PHAR: 8, PATH: 9, BILL: 10, IMAG: 11 };
    B(-30.6, -1.1, Math.PI, disTex[southB.PHAR]);
    B(-15.0, -1.1, Math.PI, disTex[southB.PATH]);
    B(6.6, -1.1, Math.PI, disTex[southB.BILL]);
    B(22.0, -1.1, Math.PI, disTex[southB.IMAG]);
    B(-22.4, -1.1, Math.PI, docTex[2]);
    B(-6.6, -1.1, Math.PI, healthTex[3]);
    B(15.0, -1.1, Math.PI, healthTex[4]);
    B(30.5, -1.1, Math.PI, docTex[6]);

    // ---- Corridor B north wall (z = -3.9, faces +Z) : top doctors ----
    [31.2, -22.4, -15.0, -6.6, 6.6, 14.8, 22.0, 30.2].forEach((x, i) => {
      const iz = x < -18.4 ? 0 : x < 2.9 ? 1 : x < 18.4 ? 2 : 3;
      this._addBoard(x, 2.04, -3.9 + WALL_GAP, 0, i % 2 ? docTex[iz + 4] : docTex[iz]);
    });

    // ---- Corridor A north wall (z = -17, faces +Z) : row-1 diseases + guides ----
    B(-30.6, -16.9, 0, disTex[0]);            // GM
    B(-15.0, -16.9, 0, disTex[1]);            // CARD
    B(6.6, -16.9, 0, disTex[2]);              // DERM
    B(22.0, -16.9, 0, disTex[3]);             // OPHT
    B(-22.0, -16.9, 0, healthTex[5]);
    B(-6.5, -16.9, 0, healthTex[0]);
    B(15.0, -16.9, 0, healthTex[1]);
    B(30.5, -16.9, 0, healthTex[2]);

    // ---- Corridor A south wall (z = -14, faces -Z) : row-2 diseases + doctors ----
    B(-30.6, -14.1, Math.PI, disTex[4]);      // ORTH
    B(-15.0, -14.1, Math.PI, disTex[5]);      // PAED
    B(6.6, -14.1, Math.PI, disTex[6]);        // NEURO
    B(22.0, -14.1, Math.PI, disTex[7]);       // ENT
    B(-22.0, -14.1, Math.PI, docTex[2]);
    B(-6.5, -14.1, Math.PI, docTex[3]);
    B(15.0, -14.1, Math.PI, docTex[1]);
    B(30.5, -14.1, Math.PI, docTex[6]);

    // ---- Central spine walls (x = ±2.9) ----
    const westZ = [-23.5, -19.5, -11.0, -7.2, 2.2, 6.2];
    westZ.forEach((z, i) => this._addBoard(-2.9 + WALL_GAP, 2.04, z, Math.PI / 2,
      [docTex[0], docTex[4], docTex[3], healthTex[3], healthTex[4], disTex[8]][i]));
    const eastZ = [-23.5, -19.5, -11.0, -7.2, 2.2, 6.2];
    eastZ.forEach((z, i) => this._addBoard(2.9 - WALL_GAP, 2.04, z, -Math.PI / 2,
      [docTex[5], docTex[2], docTex[1], healthTex[0], healthTex[5], disTex[9]][i]));

    // ---- Inside every department: disease board + doctor/health board on the
    // walls and a coloured high strip, so cinematic room close-ups and walk
    // view never show blank walls. ----
    const roomInfo = [
      // code, cx, cz, mid, backZ, backRot, sideX, sideRot, doc/health tex
      ['GM', -26.25, -22, 0, -26.86, 0, -33.86, Math.PI / 2, docTex[4]],
      ['CARD', -10.75, -22, 1, -26.86, 0, -18.36, Math.PI / 2, docTex[0]],
      ['DERM', 10.75, -22, 2, -26.86, 0, 3.14, Math.PI / 2, docTex[5]],
      ['OPHT', 26.25, -22, 3, -26.86, 0, 18.64, Math.PI / 2, docTex[7]],
      ['ORTH', -26.25, -9, 4, -4.14, Math.PI, -33.86, Math.PI / 2, docTex[2]],
      ['PAED', -10.75, -9, 5, -4.14, Math.PI, -18.36, Math.PI / 2, docTex[3]],
      ['NEURO', 10.75, -9, 6, -4.14, Math.PI, 3.14, Math.PI / 2, docTex[1]],
      ['ENT', 26.25, -9, 7, -4.14, Math.PI, 18.64, Math.PI / 2, docTex[6]],
      ['PHAR', -26.25, 4, 8, 8.86, Math.PI, -33.86, Math.PI / 2, healthTex[3]],
      ['PATH', -10.75, 4, 9, 8.86, Math.PI, -18.36, Math.PI / 2, healthTex[0]],
      ['BILL', 10.75, 4, 10, 8.86, Math.PI, 3.14, Math.PI / 2, healthTex[5]],
      ['IMAG', 26.25, 4, 11, 8.86, Math.PI, 18.64, Math.PI / 2, healthTex[2]],
    ];
    for (const [code, cx, cz, idx, bz, brot, sx, srot, sideTex] of roomInfo) {
      // Center of the back wall
      this._addBoard(cx, 2.22, bz, brot, disTex[idx], 1.34, 1.32, 0x37474f);
      // Side wall
      this._addBoard(sx, 2.22, cz, srot, sideTex, 1.3, 1.45, 0x455a64);
      // High colour strip near the top of the back wall
      const d = DISEASES[idx];
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(10.5, 0.09, 0.05),
        new THREE.MeshStandardMaterial({ color: d.color, emissive: d.color, emissiveIntensity: 1.2, roughness: 0.4 })
      );
      const nx = Math.sin(brot) * 0.05, nz = Math.cos(brot) * 0.05;
      strip.position.set(cx + nx, 3.2, bz + nz);
      strip.rotation.y = brot;
      this.group.add(strip);
    }
  }

  _buildBanners() {
    const tex = BANNERS.map((b) => makeBannerTexture(b.text, b.a, b.b));
    // Lobby high frieze (two 30 m stretches with the central corridor gap)
    this._addBanner(-18.5, 3.32, 9.1 + 0.05, 0, tex[0], 30.8);
    this._addBanner(18.5, 3.32, 9.1 + 0.05, 0, tex[1], 30.8);

    // Corridor A north side (GM, CARD, DERM, OPHT)
    this._addBanner(-26.25, 3.31, -16.9 + 0.05, 0, tex[2], 14.8);
    this._addBanner(-10.75, 3.31, -16.9 + 0.05, 0, tex[3], 14.8);
    this._addBanner(10.75, 3.31, -16.9 + 0.05, 0, tex[4], 14.8);
    this._addBanner(26.25, 3.31, -16.9 + 0.05, 0, tex[5], 14.8);
    // Corridor A south side (ORTH, PAED, NEURO, ENT)
    this._addBanner(-26.25, 3.31, -14.1 - 0.05, Math.PI, tex[6], 14.8);
    this._addBanner(-10.75, 3.31, -14.1 - 0.05, Math.PI, tex[7], 14.8);
    this._addBanner(10.75, 3.31, -14.1 - 0.05, Math.PI, tex[8], 14.8);
    this._addBanner(26.25, 3.31, -14.1 - 0.05, Math.PI, tex[9], 14.8);
    // Corridor B south side (PHAR, PATH, BILL, IMAG)
    this._addBanner(-26.25, 3.31, -1.1 - 0.05, Math.PI, tex[10], 14.8);
    this._addBanner(-10.75, 3.31, -1.1 - 0.05, Math.PI, tex[11], 14.8);
    this._addBanner(10.75, 3.31, -1.1 - 0.05, Math.PI, tex[12], 14.8);
    this._addBanner(26.25, 3.31, -1.1 - 0.05, Math.PI, tex[13], 14.8);
    // Corridor B north side
    this._addBanner(-26.25, 3.31, -3.9 + 0.05, 0, tex[14], 14.8);
    this._addBanner(-10.75, 3.31, -3.9 + 0.05, 0, tex[15], 14.8);
    this._addBanner(10.75, 3.31, -3.9 + 0.05, 0, tex[16], 14.8);
    this._addBanner(26.25, 3.31, -3.9 + 0.05, 0, tex[17], 14.8);

    // Central spine high friezes, one per room wall segment (x = ±2.9)
    const side = (x, z, len, rotY, t) => this._addBanner(x, 3.31, z, rotY, tex[t], len, 0.34);
    side(-2.86, -22, 9.8, Math.PI / 2, 3);
    side(-2.86, -9, 9.6, Math.PI / 2, 7);
    side(-2.86, 4, 9.6, Math.PI / 2, 10);
    side(2.86, -22, 9.8, -Math.PI / 2, 4);
    side(2.86, -9, 9.6, -Math.PI / 2, 8);
    side(2.86, 4, 9.6, -Math.PI / 2, 12);
  }

  _buildCeilingAndLights() {
    const beamMat = new THREE.MeshStandardMaterial({ color: 0xf2f6f8, roughness: 0.55, metalness: 0.1 });
    const ledColors = [0x67e8f9, 0xfde68a, 0xa7f3d0, 0xc4b5fd, 0xfbcfe8, 0x93c5fd];
    const addBeam = (w, d, x, z, colorIdx) => {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, d), beamMat);
      beam.position.set(x, 3.47, z);
      this.group.add(beam);
      const col = ledColors[colorIdx % ledColors.length];
      const led = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(1.4, (w > d ? w * 0.55 : w * 0.5)), 0.035, Math.max(0.06, Math.min(w, d) * 0.45)),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.9, roughness: 0.35 })
      );
      led.position.set(x, 3.385, z);
      this.group.add(led);
      this.lightStrips.push({ mat: led.material, base: 1.9, phase: x * 0.21 + z * 0.13 });
    };

    // Lobby cross beams
    addBeam(24, 0.16, 0, 11.8, 0);
    addBeam(26, 0.16, 0, 14.2, 1);
    addBeam(22, 0.16, 0, 17.0, 2);
    // Central spine beams
    const spineBeams = [8.0, 5.0, 1.5, -2.0, -6.0, -9.5, -13.0];
    spineBeams.forEach((z, i) => addBeam(6.1, 0.16, 0, z, i));
    // Corridor A beams
    [-26.25, -18.5, -10.75, 10.75, 18.5, 26.25].forEach((x, i) => addBeam(0.16, 3.0, x, -15.5, i + 1));
    // Corridor B beams
    [-26.25, -18.5, -10.75, 0, 10.75, 18.5, 26.25].forEach((x, i) => addBeam(0.16, 3.0, x, -2.5, i + 3));

    // Spinning ceiling fans hung from beams
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x5b3a29, roughness: 0.6, metalness: 0.15 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xd7dee3, roughness: 0.35, metalness: 0.7 });
    const addFan = (x, z, color = 0xbfe9ff, scale = 1) => {
      const root = new THREE.Group();
      root.position.set(x, 3.46, z);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 8), metalMat);
      rod.position.y = -0.17; root.add(rod);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.11, 12), metalMat);
      hub.position.y = -0.36; root.add(hub);
      const rotor = new THREE.Group();
      rotor.position.y = -0.41;
      for (let i = 0; i < 4; i++) {
        const arm = new THREE.Group();
        arm.rotation.y = (i * Math.PI) / 2;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.14), bladeMat);
        blade.position.x = 0.37;
        arm.add(blade);
        rotor.add(arm);
      }
      root.add(rotor);
      const bulb = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.075, 0.08, 12),
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: color, emissiveIntensity: 1.6, roughness: 0.3 })
      );
      bulb.position.y = -0.45; root.add(bulb);
      root.scale.setScalar(scale);
      if (scale < 1) { root.position.y = 3.46; }
      this.group.add(root);
      this.fans.push({ rotor, speed: 2.6 + Math.random() * 1.3, phase: Math.random() * 6 });
    };
    addFan(-8, 14.2, 0xffe0ad);
    addFan(8, 14.2, 0x9fe8ff);
    addFan(0, 11.8, 0xffffff);
    addFan(0, 17.0, 0xa7f3d0);
    addFan(0, 5.0, 0x93c5fd);
    addFan(0, -9.5, 0xc4b5fd);
    addFan(-18.5, -15.5, 0xfde68a);
    addFan(18.5, -15.5, 0xa7f3d0);
    addFan(-18.5, -2.5, 0x9fe8ff);
    addFan(18.5, -2.5, 0xfbcfe8);

    // Soft coloured point lights in the main public areas.
    const lights = [
      { pos: [0, 3.0, 14.0], color: 0xffd9a8, intensity: 22, dist: 26 },
      { pos: [0, 3.0, 1.5], color: 0x9fdcff, intensity: 18, dist: 22 },
      { pos: [0, 3.0, -15.3], color: 0xc4b5fd, intensity: 20, dist: 24 },
      { pos: [0, 3.0, -2.5], color: 0x9ff5df, intensity: 16, dist: 20 },
    ];
    for (const l of lights) {
      const pl = new THREE.PointLight(l.color, l.intensity, l.dist, 2);
      pl.position.set(l.pos[0], l.pos[1], l.pos[2]);
      this.scene.add(pl);
      this.pointLights.push(pl);
    }

    // Coloured low strip lights along the top of the lobby wall.
    const stripCols = [0x38bdf8, 0xfbbf24, 0x34d399, 0xf472b6, 0xa78bfa];
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(10.5, 0.05, 0.05),
        new THREE.MeshStandardMaterial({ color: stripCols[i], emissive: stripCols[i], emissiveIntensity: 1.5, roughness: 0.3 })
      );
      m.position.set(-26 + i * 13, 2.92, 9.2);
      this.group.add(m);
    }
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const f of this.fans) f.rotor.rotation.y += dt * f.speed;
    const t = performance.now() * 0.001;
    for (const s of this.lightStrips) {
      s.mat.emissiveIntensity = s.base + Math.sin(t * 0.9 + s.phase) * 0.22;
    }
  }

  getState() {
    return {
      ready: this.ready,
      posters: this.posters.length,
      fans: this.fans.length,
      pointLights: this.pointLights.length,
      removedFurniture: this.removedFurniture,
      textures: this._tex ? { doctors: this._tex.docs.length, diseases: this._tex.diseases.length, health: this._tex.health.length } : null,
    };
  }
}
