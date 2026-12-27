import { useRef, useState, type PointerEvent } from 'react'
import { NavLink, useLocation, useNavigate, useNavigation } from 'react-router'
import { css } from 'styled-system/css'
import { SlidersIcon } from '../ui/Icons'
import {
  ADMIN_NAV_ITEMS,
  NAV_ITEMS,
  adminHeadingStyle,
  navLinkActiveStyle,
  navLinkStyle,
} from './navigation'

const tabStyle = css.raw({
  // カプセルより手前に出す
  position: 'relative',
  flex: 1,
  minW: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '2px',
  minH: '52px',
  fontSize: '11px',
  whiteSpace: 'nowrap',
  fontWeight: '500',
  // 後ろの内容が透けるので、文字は濃くして読めるようにする
  color: 'fg',
  bg: 'transparent',
  cursor: 'pointer',
  transition: 'transform 0.2s',
  // 後ろに文字が透けても読めるように、文字のまわりを白くぼかす
  textShadow: '0 0 4px rgba(255, 255, 255, 0.9)',
  _hover: { color: 'fg' },
})
const tabActiveStyle = css.raw({
  color: 'accent.fg',
  fontWeight: '600',
  _hover: { color: 'accent.fg' },
})

/** なぞっている間、カプセルの下にあるタブは少し大きくする（レンズを通して見ているように） */
const tabMagnifiedStyle = css.raw({ transform: 'scale(1.12)' })

const barStyle = css({
  position: 'relative',
  display: 'flex',
  p: '4px',
  // バーの上で指を動かしても、ページをスクロールさせない
  touchAction: 'none',
  userSelect: 'none',
})
/** バーの左右の余白（barStyle の p と同じ） */
const BAR_PADDING = 4

/**
 * iPhone のリキッドグラス風のバーの本体。後ろの内容を少しだけぼかして透かす。
 * 真ん中は薄く、上下のふちに光と影を入れて、ガラスの厚みがあるように見せる。
 * バーそのものではなく中に敷くのは、上に重ねるカプセルのガラスにも後ろの内容を透かすため
 * （ガラスを入れ子にすると、内側のガラスには後ろの内容が透けない）
 */
const glassStyle = css({
  position: 'absolute',
  inset: 0,
  borderRadius: 'full',
  background:
    'linear-gradient(180deg, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.12) 40%, rgba(255, 255, 255, 0.3))',
  backdropFilter: 'blur(6px) saturate(200%)',
  // 上から順に、バーが落とす影（2つ）・上のふちの光・下のふちの影・左右のふちの影
  boxShadow: `
    0 12px 32px rgba(15, 23, 42, 0.18),
    0 2px 6px rgba(15, 23, 42, 0.1),
    inset 0 2px 3px rgba(255, 255, 255, 1),
    inset 0 -3px 6px rgba(100, 130, 170, 0.28),
    inset 6px 0 8px -6px rgba(100, 130, 170, 0.4),
    inset -6px 0 8px -6px rgba(100, 130, 170, 0.4)
  `,
})

/** ガラスのふちの細い線。左上と右下だけを強く光らせる（内側をくり抜いて線だけを残す） */
const glassRimStyle = css({
  position: 'absolute',
  inset: 0,
  borderRadius: 'full',
  p: '1px',
  background:
    'linear-gradient(120deg, rgba(255, 255, 255, 1), rgba(120, 150, 190, 0.45) 30%, rgba(120, 150, 190, 0.45) 70%, rgba(255, 255, 255, 1))',
  mask: 'linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)',
})

/** 開いているページのタブの後ろに敷くカプセル。ページを移ると、次のタブへ滑って動く */
const capsuleStyle = css.raw({
  position: 'absolute',
  top: '4px',
  bottom: '4px',
  left: '4px',
  borderRadius: 'full',
  bg: 'rgba(59, 130, 246, 0.16)',
  boxShadow: 'inset 0 1px 2px rgba(255, 255, 255, 0.9), inset 0 -1px 2px rgba(59, 130, 246, 0.2)',
  // 少し行きすぎてから戻る動き
  transition:
    'translate 0.45s cubic-bezier(0.34, 1.3, 0.64, 1), scale 0.35s cubic-bezier(0.34, 1.6, 0.64, 1), background-color 0.2s',
  _motionReduce: { transition: 'none' },
})
/** なぞっている間のカプセル。バーから浮き上がった、透明なガラスのレンズにする */
const capsuleLiftedStyle = css.raw({
  scale: '1.25',
  bg: 'rgba(255, 255, 255, 0.12)',
  backdropFilter: 'brightness(1.06) saturate(160%)',
  // 上から順に、レンズが落とす影・ふちの線・上のふちの光・下のふちの影
  boxShadow: `
    0 6px 18px rgba(15, 23, 42, 0.22),
    0 0 0 0.5px rgba(100, 130, 170, 0.5),
    inset 0 2px 4px rgba(255, 255, 255, 1),
    inset 0 -3px 6px rgba(100, 130, 170, 0.35)
  `,
  // 指に遅れずについていく
  transition:
    'translate 0.1s ease-out, scale 0.35s cubic-bezier(0.34, 1.6, 0.64, 1), background-color 0.2s',
})

/** 指がこの距離（px）より横に動いたら、押しただけでなく「なぞり始めた」とみなす */
const SLIDE_START_DISTANCE = 6
/** 指を動かさなくても、この時間（ミリ秒）押し続けたら「なぞり始めた」とみなす */
const LONG_PRESS_MS = 200

/**
 * スマホ幅の下部タブバー（管理者メニューは「管理」から開く）。
 * iPhone のタブバーと同じように、押し続けるか横になぞるとカプセルが浮いて指についてきて、
 * 指を離したところのタブに切り替わる
 */
export function MobileTabBar({ isAdmin }: { isAdmin: boolean }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  // 次のページを読み込んでいる間は、移る先のタブを選んだことにする（読み込みを待たずにカプセルを動かす）
  const nextLocation = useNavigation().location
  const { pathname } = nextLocation ?? location
  const adminActive = pathname.startsWith('/admin')

  // 開いているページのタブが左から何番目か。どのタブのページでもなければ -1（「管理」は最後に並ぶ）
  const adminIndex = NAV_ITEMS.length
  const tabCount = isAdmin ? NAV_ITEMS.length + 1 : NAV_ITEMS.length
  const activeIndex = adminActive
    ? adminIndex
    : NAV_ITEMS.findIndex(({ to, end }) => (end ? pathname === to : pathname.startsWith(to)))

  // なぞっている間のカプセルの位置。左端のタブが 0、次が 1 で、タブの間は 0.5 のような小数になる。なぞっていなければ null
  const [slidePosition, setSlidePosition] = useState<number | null>(null)
  const isSliding = slidePosition !== null
  const capsulePosition = slidePosition ?? activeIndex
  const highlightedIndex = Math.round(capsulePosition)

  // 押している指の情報。描き直しには関係しないので、state ではなく ref に置く
  const pressRef = useRef<{ startX: number; isSliding: boolean; timer: number } | null>(null)
  const ignoreClickRef = useRef(false)

  /** 指の横の位置から、カプセルの位置を求める（カプセルの真ん中を指に合わせる） */
  const findSlidePosition = (bar: HTMLElement, clientX: number) => {
    const { left, width } = bar.getBoundingClientRect()
    const tabWidth = (width - BAR_PADDING * 2) / tabCount
    const position = (clientX - left - BAR_PADDING) / tabWidth - 0.5
    return Math.min(Math.max(position, 0), tabCount - 1)
  }

  const startSlide = (bar: HTMLElement, pointerId: number, clientX: number) => {
    if (!pressRef.current) return
    // バーの外に出ても、続きと指を離したことを受け取れるようにする
    bar.setPointerCapture(pointerId)
    window.clearTimeout(pressRef.current.timer)
    pressRef.current.isSliding = true
    setSlidePosition(findSlidePosition(bar, clientX))
  }

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    // 2 本目の指や右クリックは無視する
    if (!e.isPrimary || e.button !== 0) return
    // 新しく押したので、前になぞったときの「click を無視する」は終わりにする
    ignoreClickRef.current = false
    const bar = e.currentTarget
    const { pointerId, clientX: startX } = e
    const timer = window.setTimeout(() => startSlide(bar, pointerId, startX), LONG_PRESS_MS)
    pressRef.current = { startX, isSliding: false, timer }
  }

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const press = pressRef.current
    if (!press) return
    if (press.isSliding) {
      setSlidePosition(findSlidePosition(e.currentTarget, e.clientX))
      return
    }
    if (Math.abs(e.clientX - press.startX) < SLIDE_START_DISTANCE) return
    startSlide(e.currentTarget, e.pointerId, e.clientX)
  }

  /** なぞるのをやめる。なぞっていたら true を返す（押しただけなら false） */
  const endPress = () => {
    const press = pressRef.current
    if (!press) return false
    window.clearTimeout(press.timer)
    pressRef.current = null
    setSlidePosition(null)
    return press.isSliding
  }

  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    // 押しただけなら、いつものリンクとして動かす
    if (!endPress()) return

    // なぞって指を離した直後にも click が届くことがあるので、それだけ無視する
    ignoreClickRef.current = true
    window.setTimeout(() => (ignoreClickRef.current = false), 300)

    const index = Math.round(findSlidePosition(e.currentTarget, e.clientX))
    if (index === adminIndex) {
      setOpen(true)
      return
    }
    setOpen(false)
    navigate(NAV_ITEMS[index].to)
  }

  return (
    <div
      className={css({
        display: { base: 'block', md: 'none' },
        // 画面の下に浮かせる（本文は後ろを通ってスクロールする）
        position: 'fixed',
        left: '20px',
        right: '20px',
        bottom: '12px',
        zIndex: 20,
      })}
    >
      {open && (
        <>
          <button
            type="button"
            aria-label="メニューを閉じる"
            onClick={() => setOpen(false)}
            className={css({
              position: 'fixed',
              inset: 0,
              zIndex: 10,
              bg: 'transparent',
              cursor: 'default',
            })}
          />
          <div
            className={css({
              position: 'absolute',
              right: 0,
              bottom: '100%',
              mb: 'sm',
              zIndex: 11,
              minW: '200px',
              p: 'xs',
              display: 'flex',
              flexDirection: 'column',
              bg: 'surface',
              borderWidth: '1px',
              borderRadius: 'lg',
              shadow: 'island',
            })}
          >
            <p className={adminHeadingStyle}>管理者メニュー</p>
            {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  css(navLinkStyle, { py: 'md' }, isActive && navLinkActiveStyle)
                }
              >
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
          </div>
        </>
      )}
      <nav
        aria-label="メインメニュー"
        className={barStyle}
        // iPhone でリンクを押し続けたときに出る、ページのプレビューを出さない
        style={{ WebkitTouchCallout: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={endPress}
        onClickCapture={(e) => {
          if (!ignoreClickRef.current) return
          e.preventDefault()
          e.stopPropagation()
        }}
        // リンクをつかんで動かす操作（マウス）と、押し続けたときのメニュー（Android）を止める
        onDragStart={(e) => e.preventDefault()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <span aria-hidden="true" className={glassStyle} />
        <span aria-hidden="true" className={glassRimStyle} />
        {capsulePosition >= 0 && (
          <span
            aria-hidden="true"
            className={css(capsuleStyle, isSliding && capsuleLiftedStyle)}
            style={{
              width: `calc((100% - ${BAR_PADDING * 2}px) / ${tabCount})`,
              // transform ではなく translate を使うのは、scale（浮いたときの拡大）で移動する距離まで伸びないようにするため
              translate: `${capsulePosition * 100}%`,
            }}
          />
        )}
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }, index) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={css(
              tabStyle,
              index === highlightedIndex && tabActiveStyle,
              isSliding && index === highlightedIndex && tabMagnifiedStyle,
            )}
          >
            <Icon size={22} />
            {label}
          </NavLink>
        ))}
        {isAdmin && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((isOpen) => !isOpen)}
            className={css(
              tabStyle,
              (open || highlightedIndex === adminIndex) && tabActiveStyle,
              isSliding && highlightedIndex === adminIndex && tabMagnifiedStyle,
            )}
          >
            <SlidersIcon size={22} />
            管理
          </button>
        )}
      </nav>
    </div>
  )
}
