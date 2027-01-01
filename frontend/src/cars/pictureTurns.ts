/** As many as a browser asks for at once without HTTPS. With it, it would ask for all of them. */
const AT_ONCE = 6

let loading = 0
const waiting = new Set<() => void>()

/**
 * The small pictures take turns, in the whole app, so that a car with 60 photos does not keep the
 * server from everything else. Runs `start` once there is room. Call what it returns when the
 * picture has loaded, failed or gone, or is not wanted any more.
 */
export function takeTurn(start: () => void): () => void {
  let mine = false
  const begin = () => {
    waiting.delete(begin)
    mine = true
    loading++
    start()
  }
  if (loading < AT_ONCE) begin()
  else waiting.add(begin)
  return () => {
    waiting.delete(begin)
    if (!mine) return
    mine = false
    loading--
    const [next] = waiting
    next?.()
  }
}
