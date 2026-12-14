// A small Z-machine (version 3) interpreter: enough to run Zork I, II and III.
// Written for this page. The story files are Infocom's, released by Microsoft under the MIT licence (LICENSE.txt).
//
//   const zm = new ZMachine(bytes, {print(text), status(room, right), save(state), restore(), quit()});
//   zm.run();               // runs until the game wants a line of input (zm.waiting) or quits (zm.done)
//   zm.input("open mailbox");  zm.run();
"use strict";

class ZMachine {
  constructor(story, io){
    this.story = story; this.io = io;
    this.restart();
  }

  restart(){
    const m = this.m = new Uint8Array(this.story);
    if (m[0] !== 3) throw new Error("Only version 3 story files are supported");
    this.pc = this.w(6);
    this.dict = this.w(8); this.objs = this.w(0x0a); this.globals = this.w(0x0c);
    this.staticBase = this.w(0x0e); this.abbrevs = this.w(0x18);
    m[1] = (m[1] & ~0x70) | 0x00;   // status line available, no split screen, fixed-pitch font not default
    m[0x32] = 1; m[0x33] = 0;       // standard 1.0
    this.stack = []; this.frames = [];
    this.locals = new Uint16Array(15);
    this.streams3 = []; this.waiting = null; this.done = false;
    this.seed = 0;
  }

  // ---------- memory
  w(a){ return (this.m[a] << 8) | this.m[a + 1]; }
  sw(a, v){ this.m[a] = (v >> 8) & 255; this.m[a + 1] = v & 255; }
  next(){ return this.m[this.pc++]; }
  nextW(){ const v = this.w(this.pc); this.pc += 2; return v; }

  // ---------- variables
  getVar(v, inPlace){
    if (v === 0){
      if (!this.stack.length) throw new Error("Stack underflow");
      return inPlace ? this.stack[this.stack.length - 1] : this.stack.pop();
    }
    if (v < 16) return this.locals[v - 1];
    return this.w(this.globals + 2 * (v - 16));
  }
  setVar(v, val, inPlace){
    val &= 0xffff;
    if (v === 0){ if (inPlace && this.stack.length) this.stack[this.stack.length - 1] = val; else this.stack.push(val); }
    else if (v < 16) this.locals[v - 1] = val;
    else this.sw(this.globals + 2 * (v - 16), val);
  }
  store(val){ this.setVar(this.next(), val); }
  branch(cond){
    const b = this.next();
    let off = b & 63;
    if (!(b & 64)){ off = (off << 8) | this.next(); if (off & 0x2000) off -= 0x4000; }
    if (!!(b & 128) !== !!cond) return;
    if (off === 0 || off === 1) return this.ret(off);
    this.pc += off - 2;
  }

  // ---------- calls
  call(addr, args, storeVar){
    if (addr === 0){ if (storeVar !== undefined) this.setVar(storeVar, 0); return; }
    this.frames.push({pc: this.pc, store: storeVar, locals: this.locals, sp: this.stack.length});
    this.pc = addr * 2;
    const n = this.next();
    this.locals = new Uint16Array(15);
    for (let i = 0; i < n; i++) this.locals[i] = this.nextW();
    for (let i = 0; i < Math.min(n, args.length); i++) this.locals[i] = args[i];
  }
  ret(val){
    const f = this.frames.pop();
    this.stack.length = f.sp; this.locals = f.locals; this.pc = f.pc;
    if (f.store !== undefined) this.setVar(f.store, val);
  }

  // ---------- text
  decode(addr, out){                // returns the address after the string; appends text to out[0]
    const A = ["abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", " \n0123456789.,!?_#'\"/\\-:()"];
    let shift = 0, abbr = 0, esc = 0, hi = 0, s = "";
    for (;;){
      const word = this.w(addr); addr += 2;
      for (const z of [(word >> 10) & 31, (word >> 5) & 31, word & 31]){
        if (abbr){
          const a = this.w(this.abbrevs + 2 * (32 * (abbr - 1) + z)) * 2;
          const o = [""]; this.decode(a, o); s += o[0]; abbr = 0;
        } else if (esc === 1){ hi = z; esc = 2; }
        else if (esc === 2){ s += this.zscii((hi << 5) | z); esc = 0; }
        else if (z === 0) s += " ";
        else if (z < 4) abbr = z;
        else if (z < 6) { shift = z - 3; continue; }
        else if (shift === 2 && z === 6) esc = 1;
        else s += A[shift][z - 6];
        shift = 0;
      }
      if (word & 0x8000) break;
    }
    out[0] += s;
    return addr;
  }
  zscii(c){
    if (c === 13) return "\n";
    if (c >= 32 && c <= 126) return String.fromCharCode(c);
    const extra = "äöüÄÖÜß»«ëïÿËÏáéíóúýÁÉÍÓÚÝàèìòùÀÈÌÒÙâêîôûÂÊÎÔÛåÅøØãñõÃÑÕæÆçÇþðÞÐ£œŒ¡¿";
    return c >= 155 && c < 155 + extra.length ? extra[c - 155] : "?";
  }
  printAddr(addr){ const o = [""]; const end = this.decode(addr, o); this.out(o[0]); return end; }
  out(text){
    if (this.streams3.length){
      const t = this.streams3[this.streams3.length - 1];
      for (const ch of text){ this.m[t.addr + 2 + t.len++] = ch === "\n" ? 13 : ch.charCodeAt(0) & 255; }
      return;
    }
    this.io.print(text);
  }
  encode(word){                      // dictionary form: 6 Z-characters in 2 words
    const A2 = "\n0123456789.,!?_#'\"/\\-:()";
    const zs = [];
    for (const ch of word){
      const i = "abcdefghijklmnopqrstuvwxyz".indexOf(ch);
      if (i >= 0) zs.push(i + 6);
      else if (A2.indexOf(ch) >= 0) zs.push(5, A2.indexOf(ch) + 7);
      else { const c = ch.charCodeAt(0) & 255; zs.push(5, 6, c >> 5, c & 31); }
    }
    while (zs.length < 6) zs.push(5);
    return [(zs[0] << 10) | (zs[1] << 5) | zs[2], (zs[3] << 10) | (zs[4] << 5) | zs[5] | 0x8000];
  }

  // ---------- objects
  obj(o){ return this.objs + 62 + 9 * (o - 1); }
  attr(o, a){ return !!(this.m[this.obj(o) + (a >> 3)] & (128 >> (a & 7))); }
  setAttr(o, a, on){ const p = this.obj(o) + (a >> 3); if (on) this.m[p] |= 128 >> (a & 7); else this.m[p] &= ~(128 >> (a & 7)); }
  parent(o){ return this.m[this.obj(o) + 4]; }
  sibling(o){ return this.m[this.obj(o) + 5]; }
  child(o){ return this.m[this.obj(o) + 6]; }
  remove(o){
    const p = this.parent(o);
    if (!p) return;
    if (this.child(p) === o) this.m[this.obj(p) + 6] = this.sibling(o);
    else {
      let c = this.child(p);
      while (c && this.sibling(c) !== o) c = this.sibling(c);
      if (c) this.m[this.obj(c) + 5] = this.sibling(o);
    }
    this.m[this.obj(o) + 4] = 0; this.m[this.obj(o) + 5] = 0;
  }
  insert(o, d){
    this.remove(o);
    this.m[this.obj(o) + 5] = this.child(d);
    this.m[this.obj(d) + 6] = o;
    this.m[this.obj(o) + 4] = d;
  }
  props(o){ const t = this.w(this.obj(o) + 7); return t + 1 + 2 * this.m[t]; }
  findProp(o, n){                    // address of the size byte, or 0
    let a = this.props(o);
    for (;;){
      const b = this.m[a];
      if (!b) return 0;
      if ((b & 31) === n) return a;
      a += 2 + (b >> 5);
    }
  }
  objName(o){ const t = this.w(this.obj(o) + 7); const r = [""]; if (this.m[t]) this.decode(t + 1, r); return r[0]; }

  // ---------- input
  input(text){
    if (!this.waiting) return;
    const [tb, pb] = this.waiting; this.waiting = null;
    const max = this.m[tb] - 1;
    const s = text.toLowerCase().slice(0, max);
    for (let i = 0; i < s.length; i++) this.m[tb + 1 + i] = s.charCodeAt(i) & 255;
    this.m[tb + 1 + s.length] = 0;
    this.tokenise(tb, pb, s);
  }
  tokenise(tb, pb, s){
    const nsep = this.m[this.dict], seps = String.fromCharCode(...this.m.subarray(this.dict + 1, this.dict + 1 + nsep));
    const elen = this.m[this.dict + 1 + nsep], count = this.w(this.dict + 2 + nsep), first = this.dict + 4 + nsep;
    const words = [];
    let i = 0;
    while (i < s.length){
      if (s[i] === " "){ i++; continue; }
      if (seps.includes(s[i])){ words.push([s[i], i]); i++; continue; }
      let j = i;
      while (j < s.length && s[j] !== " " && !seps.includes(s[j])) j++;
      words.push([s.slice(i, j), i]); i = j;
    }
    const n = Math.min(words.length, this.m[pb]);
    this.m[pb + 1] = n;
    for (let k = 0; k < n; k++){
      const [word, pos] = words[k], [a, b] = this.encode(word.slice(0, 6));
      let lo = 0, hi = count - 1, found = 0;
      while (lo <= hi){
        const mid = (lo + hi) >> 1, e = first + mid * elen;
        const d = this.w(e) - a || this.w(e + 2) - b;
        if (!d){ found = e; break; }
        if (d < 0) lo = mid + 1; else hi = mid - 1;
      }
      this.sw(pb + 2 + 4 * k, found); this.m[pb + 4 + 4 * k] = word.length; this.m[pb + 5 + 4 * k] = pos + 1;
    }
  }
  showStatus(){
    const room = this.objName(this.getVar(16));
    const a = this.getVar(17) << 16 >> 16, b = this.getVar(18);
    const right = this.m[1] & 2 ? `Time: ${a}:${String(b).padStart(2, "0")}` : `Score: ${a}  Moves: ${b}`;
    this.io.status && this.io.status(room, right);
  }
  random(n){
    n = n << 16 >> 16;
    if (n <= 0){ this.seed = -n; return 0; }
    if (this.seed){ this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff; return (this.seed >> 8) % n + 1; }
    return Math.floor(Math.random() * n) + 1;
  }

  // ---------- save / restore (our own format: dynamic memory + stacks)
  snapshot(){
    const dyn = this.m.subarray(0, this.staticBase);
    let bin = ""; for (let i = 0; i < dyn.length; i++) bin += String.fromCharCode(dyn[i]);
    return JSON.stringify({serial: this.serial(), mem: btoa(bin), pc: this.pc, stack: this.stack, locals: [...this.locals],
      frames: this.frames.map(f => ({pc: f.pc, store: f.store, locals: [...f.locals], sp: f.sp}))});
  }
  load(json){
    const s = JSON.parse(json);
    if (s.serial !== this.serial()) return false;
    const bin = atob(s.mem);
    const keep = [this.m[0x10], this.m[0x11]];
    for (let i = 0; i < bin.length; i++) this.m[i] = bin.charCodeAt(i);
    this.m[0x10] = keep[0]; this.m[0x11] = keep[1];
    this.pc = s.pc; this.stack = s.stack; this.locals = Uint16Array.from(s.locals);
    this.frames = s.frames.map(f => ({pc: f.pc, store: f.store === null ? undefined : f.store, locals: Uint16Array.from(f.locals), sp: f.sp}));
    return true;
  }
  serial(){ return String.fromCharCode(...this.m.subarray(0x12, 0x18)) + this.w(2); }

  // ---------- the loop
  run(){
    let n = 0;
    while (!this.waiting && !this.done){
      this.step();
      if (++n > 5e6) throw new Error("Story is stuck in a loop");
    }
  }
  step(){
    const start = this.pc, op = this.next();
    let ops = [], kind, num;
    if (op < 0x80){                                   // long form, 2OP
      kind = 2; num = op & 31;
      ops.push(op & 0x40 ? this.getVar(this.next()) : this.next());
      ops.push(op & 0x20 ? this.getVar(this.next()) : this.next());
    } else if (op < 0xc0){                            // short form
      num = op & 15;
      const t = (op >> 4) & 3;
      if (t === 3) kind = 0;
      else { kind = 1; ops.push(t === 0 ? this.nextW() : t === 1 ? this.next() : this.getVar(this.next())); }
    } else {                                          // variable form
      kind = op & 0x20 ? 3 : 2; num = op & 31;
      const types = this.next();
      for (let s = 6; s >= 0; s -= 2){
        const t = (types >> s) & 3;
        if (t === 3) break;
        ops.push(t === 0 ? this.nextW() : t === 1 ? this.next() : this.getVar(this.next()));
      }
    }
    const S = v => v << 16 >> 16;
    const [a, b] = ops;
    if (kind === 2) switch (num){
      case 1: return this.branch(ops.slice(1).some(x => x === a));
      case 2: return this.branch(S(a) < S(b));
      case 3: return this.branch(S(a) > S(b));
      case 4: { const v = S(this.getVar(a, true)) - 1; this.setVar(a, v, true); return this.branch(v < S(b)); }
      case 5: { const v = S(this.getVar(a, true)) + 1; this.setVar(a, v, true); return this.branch(v > S(b)); }
      case 6: return this.branch(a && this.parent(a) === b);
      case 7: return this.branch((a & b) === b);
      case 8: return this.store(a | b);
      case 9: return this.store(a & b);
      case 10: return this.branch(a && this.attr(a, b));
      case 11: return a && this.setAttr(a, b, true);
      case 12: return a && this.setAttr(a, b, false);
      case 13: return this.setVar(a, b, true);
      case 14: return a && b && this.insert(a, b);
      case 15: return this.store(this.w((a + 2 * S(b)) & 0xffff));
      case 16: return this.store(this.m[(a + S(b)) & 0xffff]);
      case 17: {
        const p = a && this.findProp(a, b);
        if (!p) return this.store(this.w(this.objs + 2 * (b - 1)));
        return this.store(this.m[p] >> 5 ? this.w(p + 1) : this.m[p + 1]);
      }
      case 18: { const p = a && this.findProp(a, b); return this.store(p ? p + 1 : 0); }
      case 19: {
        if (!a) return this.store(0);
        if (!b) return this.store(this.m[this.props(a)] & 31);
        const p = this.findProp(a, b);
        if (!p) throw new Error("get_next_prop on a missing property");
        return this.store(this.m[p + 2 + (this.m[p] >> 5)] & 31);
      }
      case 20: return this.store(S(a) + S(b));
      case 21: return this.store(S(a) - S(b));
      case 22: return this.store(Math.imul(S(a), S(b)));
      case 23: if (!S(b)) throw new Error("Division by zero"); return this.store(Math.trunc(S(a) / S(b)));
      case 24: if (!S(b)) throw new Error("Division by zero"); return this.store(S(a) % S(b));
    }
    if (kind === 1) switch (num){
      case 0: return this.branch(a === 0);
      case 1: { const v = a ? this.sibling(a) : 0; this.store(v); return this.branch(v); }
      case 2: { const v = a ? this.child(a) : 0; this.store(v); return this.branch(v); }
      case 3: return this.store(a ? this.parent(a) : 0);
      case 4: return this.store(a ? (this.m[a - 1] >> 5) + 1 : 0);
      case 5: return this.setVar(a, S(this.getVar(a, true)) + 1, true);
      case 6: return this.setVar(a, S(this.getVar(a, true)) - 1, true);
      case 7: return this.printAddr(a);
      case 9: return a && this.remove(a);
      case 10: return a && this.out(this.objName(a));
      case 11: return this.ret(a);
      case 12: this.pc += S(a) - 2; return;
      case 13: return this.printAddr(a * 2);
      case 14: return this.store(this.getVar(a, true));
      case 15: return this.store(~a);
    }
    if (kind === 0) switch (num){
      case 0: return this.ret(1);
      case 1: return this.ret(0);
      case 2: this.pc = this.printAddr(this.pc); return;
      case 3: this.pc = this.printAddr(this.pc); this.out("\n"); return this.ret(1);
      case 4: return;
      case 5: {
        const at = this.pc; let ok = false;
        try { ok = this.io.save(this.snapshot()) !== false; } catch (e) { ok = false; }
        this.pc = at; return this.branch(ok);
      }
      case 6: {
        let data = null;
        try { data = this.io.restore(); } catch (e) {}
        if (data && this.load(data)) return this.branch(true);
        return this.branch(false);
      }
      case 7: this.restart(); return;
      case 8: return this.ret(this.stack.pop());
      case 9: this.stack.pop(); return;
      case 10: this.done = true; this.io.quit && this.io.quit(); return;
      case 11: return this.out("\n");
      case 12: return this.showStatus();
      case 13: return this.branch(true);
    }
    if (kind === 3) switch (num){
      case 0: return this.call(a, ops.slice(1), this.next());
      case 1: return this.sw((a + 2 * S(b)) & 0xffff, ops[2]);
      case 2: this.m[(a + S(b)) & 0xffff] = ops[2] & 255; return;
      case 3: {
        const p = this.findProp(a, b);
        if (!p) throw new Error("put_prop on a missing property");
        if (this.m[p] >> 5) this.sw(p + 1, ops[2]); else this.m[p + 1] = ops[2] & 255;
        return;
      }
      case 4: this.showStatus(); this.waiting = [a, b]; return;
      case 5: return this.out(this.zscii(a));
      case 6: return this.out(String(S(a)));
      case 7: return this.store(this.random(a));
      case 8: return this.setVar(0, a);
      case 9: { const v = this.stack.pop(); return this.setVar(a, v, true); }
      case 10: case 11: return;                       // split_window / set_window: Zork doesn't need them
      case 19: {
        const s = S(a);
        if (s === 3) this.streams3.push({addr: b, len: 0});
        else if (s === -3){ const t = this.streams3.pop(); if (t) this.sw(t.addr, t.len); }
        return;
      }
      case 20: case 21: return;                       // input_stream, sound_effect
    }
    throw new Error(`Unknown opcode ${op.toString(16)} at ${start.toString(16)}`);
  }
}
