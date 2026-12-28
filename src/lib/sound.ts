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
