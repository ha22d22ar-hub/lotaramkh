import { Component, type ReactNode } from 'react'

/** תקלה במסך אחד לא מפילה את כל האפליקציה */
export class Guard extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError = () => ({ bad: true })
  componentDidCatch(e: unknown) { console.error(e) }
  render() { return this.state.bad ? <div className="card pad"><b>המסך הזה לא נטען</b><p>שאר האפליקציה עובדת. אם זה חוזר, ספר למנהל האפליקציה איזה מסך זה.</p><button className="btn main" onClick={() => location.reload()}>טען מחדש</button></div> : this.props.children }
}
