let ctx: AudioContext | undefined
/** הדפדפן מרשה צליל רק אחרי נגיעה במסך */
const unlock = () => { ctx ??= new AudioContext(); if (ctx.state !== 'running') void ctx.resume().catch(() => {}) }

/** שלוש נביחות: גובה שעולה ונופל מהר, עם רעש של נשיפה, דרך מסנן שמדמה פה נפתח ונסגר */
export function bark() {
  unlock()
  void ctx!.resume().then(() => {
    const c = ctx!, noise = c.createBuffer(1, c.sampleRate * .3, c.sampleRate), d = noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    for (const at of [0, .32, .95]) {
      const t = c.currentTime + .03 + at, o = c.createOscillator(), n = c.createBufferSource(), ng = c.createGain(), mouth = c.createBiquadFilter(), g = c.createGain()
      o.type = 'sawtooth'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(480, t + .05); o.frequency.exponentialRampToValueAtTime(130, t + .2)
      n.buffer = noise; ng.gain.value = .35
      mouth.type = 'bandpass'; mouth.Q.value = 1.4; mouth.frequency.setValueAtTime(500, t); mouth.frequency.exponentialRampToValueAtTime(1300, t + .06); mouth.frequency.exponentialRampToValueAtTime(450, t + .2)
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.9, t + .02); g.gain.setValueAtTime(.9, t + .09); g.gain.exponentialRampToValueAtTime(.0001, t + .22)
      o.connect(mouth); n.connect(ng).connect(mouth); mouth.connect(g).connect(c.destination)
      o.start(t); n.start(t); o.stop(t + .25); n.stop(t + .25)
    }
  }).catch(() => {})
}

const NOTES = { horn: ['sawtooth', [[233, 0, .35], [294, 0, .35], [233, .5, 1.1], [294, .5, 1.1]]], bell: ['sine', [[880, 0, 1.2], [1320, 0, .8], [880, .6, 1.4], [1320, .6, 1]]] } as const
/** פותח את הצליל בנגיעה הראשונה במסך */
export function armSound() { addEventListener('pointerdown', unlock); return () => removeEventListener('pointerdown', unlock) }
/** צופר או פעמון. אם עוד לא נגעו במסך, מחכה לנגיעה הראשונה. מחזיר פונקציה שמבטלת. */
export function play(s: keyof typeof NOTES) {
  let off = false
  unlock()
  void ctx!.resume().then(() => {
    if (off) return
    const c = ctx!, [type, notes] = NOTES[s], t = c.currentTime + .03
    for (const [f, at, len] of notes) {
      const o = c.createOscillator(), g = c.createGain()
      o.type = type; o.frequency.value = f
      g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(.22, t + at + .02); g.gain.setValueAtTime(.22, t + at + len * .6); g.gain.linearRampToValueAtTime(0, t + at + len)
      o.connect(g).connect(c.destination); o.start(t + at); o.stop(t + at + len + .05)
    }
  }).catch(() => {})
  return () => { off = true }
}
