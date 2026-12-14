import { exact, translator } from '../helpers/i18n'
import {
  expect,
  expectScreen,
  fillCreateForm,
  joinRoom,
  roomCodeFromUrl,
  test,
} from '../helpers/game'

const et = translator('et')
const en = translator('en')

test('language switch: Estonian by default, English on demand, persisted across reloads', async ({
  table,
}) => {
  const device = await table.device('switcher', { identity: null })
  const { page } = device

  // Estonian is the default UI language; the tagline is never translated.
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'et')
  await expect(page.getByText(et('app.subtitle'))).toBeVisible()
  await expect(page.getByRole('button', { name: exact(et('landing.createRoom')) })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Pick. Buzz. Win.' })).toBeVisible()

  // Switch to English.
  const english = page.getByRole('button', { name: et('language.en') })
  await english.click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('button', { name: en('language.en') })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByText(en('app.subtitle'))).toBeVisible()
  await expect(page.getByRole('button', { name: exact(en('landing.createRoom')) })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Pick. Buzz. Win.' })).toBeVisible()

  // Persisted: reload and a second tab both come up in English.
  await page.reload()
  await expect(page.getByText(en('app.subtitle'))).toBeVisible()
  const second = await device.context.newPage()
  table.watch('switcher (tab 2)', second)
  await second.goto('/')
  await expect(second.locator('html')).toHaveAttribute('lang', 'en')
  await expect(second.getByText(en('app.subtitle'))).toBeVisible()
  await second.close()

  // The whole flow follows: profile → create → lobby in English.
  await page.getByRole('button', { name: exact(en('landing.createRoom')) }).click()
  await expect(page.getByRole('heading', { name: en('profile.title') })).toBeVisible()
  await page.getByLabel(en('profile.name')).fill('Kaarel')
  await page.getByRole('button', { name: exact(en('common.continue')) }).click()
  await fillCreateForm(page, en)
  await page.getByRole('button', { name: exact(en('create.submit')) }).click()
  await page.waitForURL(/\/room\/[A-Z2-9]{5}$/)
  const code = roomCodeFromUrl(page)
  await expect(page.getByRole('button', { name: exact(en('lobby.start')) })).toBeVisible()

  // Language is per device: an Estonian player in the same room keeps Estonian.
  const guest = await table.player(1)
  await joinRoom(guest, code)
  await expect(guest.page.getByText(et('lobby.waitingForHost', { name: 'Kaarel' }))).toBeVisible()
  await expect(page.getByText(en('common.players', { n: 2 }, 2))).toBeVisible()

  // And back to Estonian (a separate tab, so the host stays in the room).
  const third = await device.context.newPage()
  table.watch('switcher (tab 3)', third)
  await third.goto('/')
  await third.getByRole('button', { name: en('language.et') }).click()
  await expect(third.locator('html')).toHaveAttribute('lang', 'et')
  await expect(third.getByText(et('app.subtitle'))).toBeVisible()
  await third.reload()
  await expect(third.getByText(et('app.subtitle'))).toBeVisible()
  await expectScreen({ ...device, page }, 'lobby')
})
