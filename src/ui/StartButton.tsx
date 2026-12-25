import { remainingToys, useGameStore } from '../store/gameStore'
import { useBirthdayStore } from '../store/birthdayStore'
import { sound } from '../audio/soundManager'

export function StartButton() {
  const status = useGameStore((s) => s.status)
  const toys = useGameStore((s) => s.toys)
  const startGrab = useGameStore((s) => s.startGrab)
  const restartGame = useGameStore((s) => s.restartGame)

  const inStockGiftCount = useBirthdayStore((s) => s.inStockGiftCount)
  const remainingDraws = useBirthdayStore((s) => s.remainingDraws)

  const grabbing = status === 'GRABBING'
  const left = remainingToys(toys)
  const ready = status === 'READY' || status === 'MOVING' || status === 'UNPAID'

  const outOfStock = inStockGiftCount === 0
  const noDrawsLeft = remainingDraws === 0
  const blocked = outOfStock || noDrawsLeft
  const enabled = ready && !blocked

  const titleText = grabbing
    ? '抓取中...'
    : outOfStock
      ? '礼物已抽完'
      : noDrawsLeft
        ? '次数已用完'
        : left === 0
          ? '补满礼盒'
          : '下爪抓取'

  const subText = outOfStock
    ? 'SOLD OUT'
    : noDrawsLeft
      ? '已达上限'
      : left === 0
        ? 'REFILL'
        : remainingDraws !== null
          ? `剩余 ${remainingDraws} 次`
          : '不限次 · DROP'

  return (
    <button
      className={`start-btn macaron-grab-btn${grabbing ? ' grabbing' : ''}${blocked ? ' blocked' : ''}`}
      disabled={!enabled}
      aria-label={
        outOfStock
          ? '礼物已抽完'
          : noDrawsLeft
            ? '次数已用完'
            : left === 0
              ? '补满生日礼盒'
              : '下爪抓取礼物'
      }
      aria-disabled={!enabled}
      onClick={() => {
        if (blocked) return
        sound.unlock()
        if (left === 0) {
          sound.play('click')
          restartGame()
          return
        }
        if (startGrab()) {
          sound.play('click')
          sound.play('descend')
          sound.vibrate(40)
        }
      }}
    >
      <span className="grab-btn-title">{titleText}</span>
      {!grabbing && <small className="grab-btn-sub">{subText}</small>}
    </button>
  )
}
