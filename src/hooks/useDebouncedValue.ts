import { useCallback, useEffect, useRef } from 'react'

/** debounce со сбросом на unmount: несохранённое значение досылается */
export function useDebouncedValue(fn: (v: string) => void, ms: number): { run: (v: string) => void; flush: () => void } {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<string | null>(null)

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (pending.current !== null) {
      const v = pending.current
      pending.current = null
      fnRef.current(v)
    }
  }, [])

  const run = useCallback(
    (v: string) => {
      pending.current = v
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, ms)
    },
    [flush, ms],
  )

  useEffect(() => flush, [flush]) // flush при размонтировании

  return { run, flush }
}
