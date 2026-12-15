import { describe, expect, it } from 'vitest'
import { isLowPowerBrowser } from '../src/lib/effects'

describe('effects level', () => {
  it('treats smart-TV browsers and old engines as low power', () => {
    expect(isLowPowerBrowser('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36')).toBe(true)
    expect(isLowPowerBrowser('Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/79.0.3945.130 Safari/537.36')).toBe(true)
    expect(isLowPowerBrowser('Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.0 TV Safari/537.36')).toBe(true)
  })

  it('keeps full effects on phones and computers', () => {
    expect(isLowPowerBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36')).toBe(false)
    expect(isLowPowerBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1')).toBe(false)
    expect(isLowPowerBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36')).toBe(false)
  })
})
