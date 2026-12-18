import { describe, expect, it } from 'vitest'
import { changePassphrase, createLock, fromBase64, isLockRecord, isSealed, normalizeCode, open, openBackup, protectBackup, protectedHeader, recoveryCode, seal, toBase64, unlock, unlockWithCode } from '../../src/vault'

// The minimum the validator accepts, so the tests stay quick; the app uses 600 000.
const FAST = 100_000
const options = { notes: true, screen: false, idleMinutes: 5 }

describe('vault (P2)', () => {
  it('seals and opens a note with the unlocked key; the stored form holds no plaintext', async () => {
    const { record, key } = await createLock('correct horse battery', options, FAST)
    const sealed = await seal(key, 'goal-1', 'Private reflections: ask Sam for advice')
    expect(isSealed(sealed)).toBe(true)
    expect(JSON.stringify(sealed)).not.toMatch(/reflections|Sam/)
    const again = await unlock(record, 'correct horse battery')
    expect(again).not.toBeNull()
    expect(await open(again!, 'goal-1', sealed)).toBe('Private reflections: ask Sam for advice')
  })

  it('refuses a wrong passphrase and a wrong recovery code', async () => {
    const { record } = await createLock('correct horse battery', options, FAST)
    expect(await unlock(record, 'correct horse batterY')).toBeNull()
    expect(await unlock(record, '')).toBeNull()
    expect(await unlockWithCode(record, recoveryCode())).toBeNull()
  })

  it('never stores the passphrase, the code or a raw key', async () => {
    const { record, code, key } = await createLock('correct horse battery', options, FAST)
    const stored = JSON.stringify(record)
    expect(stored).not.toContain('correct horse')
    expect(stored).not.toContain(normalizeCode(code))
    expect(key.extractable).toBe(false)
    expect(isLockRecord(record)).toBe(true)
    expect(record.passphrase.salt).not.toBe(record.recovery.salt)
  })

  it('a sealed note cannot be moved to another goal or altered', async () => {
    const { key } = await createLock('correct horse battery', options, FAST)
    const sealed = await seal(key, 'goal-1', 'Mine')
    await expect(open(key, 'goal-2', sealed)).rejects.toThrow()
    const data = Uint8Array.from(atob(sealed.data), c => c.charCodeAt(0))
    data[0] ^= 1
    await expect(open(key, 'goal-1', { iv: sealed.iv, data: btoa(String.fromCharCode(...data)) })).rejects.toThrow()
  })

  it('uses a fresh IV for every seal', async () => {
    const { key } = await createLock('correct horse battery', options, FAST)
    const [a, b] = await Promise.all([seal(key, 'g', 'same'), seal(key, 'g', 'same')])
    expect(a.iv).not.toBe(b.iv)
    expect(a.data).not.toBe(b.data)
  })

  it('recovers with the code, however it is typed, and sets a new passphrase that opens old notes', async () => {
    const { record, key, code } = await createLock('first passphrase', options, FAST)
    const sealed = await seal(key, 'goal-1', 'Kept across a forgotten passphrase')
    const typed = code.toLowerCase().replace(/-/g, ' ')
    expect(await unlockWithCode(record, typed)).not.toBeNull()
    const next = await changePassphrase(record, { code: typed }, 'second passphrase')
    expect(next).not.toBeNull()
    expect(await unlock(next!, 'first passphrase')).toBeNull()
    const reopened = await unlock(next!, 'second passphrase')
    expect(await open(reopened!, 'goal-1', sealed)).toBe('Kept across a forgotten passphrase')
    // The recovery code still works after the change.
    expect(await unlockWithCode(next!, code)).not.toBeNull()
  })

  it('changing the passphrase needs the current one', async () => {
    const { record } = await createLock('first passphrase', options, FAST)
    expect(await changePassphrase(record, { passphrase: 'wrong one!' }, 'second passphrase')).toBeNull()
    expect(await changePassphrase(record, { passphrase: 'first passphrase' }, 'second passphrase')).not.toBeNull()
  })

  it('recovery codes are long, unambiguous and different each time', () => {
    const codes = new Set(Array.from({ length: 50 }, recoveryCode))
    expect(codes.size).toBe(50)
    for (const code of codes) expect(code).toMatch(/^([A-HJ-NP-Z2-9]{5}-){4}[A-HJ-NP-Z2-9]{5}$/)
  })

  it('rejects malformed stored records', async () => {
    const { record } = await createLock('correct horse battery', options, FAST)
    expect(isLockRecord({ ...record, notes: false, screen: false })).toBe(false)
    expect(isLockRecord({ ...record, idleMinutes: 2 })).toBe(false)
    expect(isLockRecord({ ...record, passphrase: { ...record.passphrase, iterations: 10 } })).toBe(false)
    expect(isLockRecord({ ...record, recovery: { ...record.recovery, key: 'not base64!' } })).toBe(false)
    expect(isSealed({ iv: 'AAAA', data: 'AAAA' })).toBe(false)
    expect(() => isSealed({ iv: 'A', data: 'AAAA' })).not.toThrow()
    expect(isSealed({ iv: 'AAAAA', data: 'AAAAAAAAAAAAAAAAAAAAAAAA' })).toBe(false)
  })

  it('a passphrase change raises weak stored key stretching to the current strength', async () => {
    const { record } = await createLock('first passphrase', options, FAST)
    const changed = await changePassphrase(record, { passphrase: 'first passphrase' }, 'second passphrase')
    expect(changed!.passphrase.iterations).toBe(600_000)
  })
})

describe('passphrase-protected backups (RP05)', () => {
  it('opens with the right passphrase and reveals nothing with a wrong one', async () => {
    const plain = JSON.stringify({ format: 'vision-board-backup', notes: [{ text: 'synthetic secret note' }], photos: [{ data: 'AAAA' }] })
    const sealed = await protectBackup(plain, 'correct horse battery', 100_000)
    expect(sealed).not.toContain('synthetic secret')
    const header = protectedHeader(sealed)!
    expect(header.iterations).toBe(100_000)
    expect(await openBackup(header, 'correct horse battery')).toBe(plain)
    expect(await openBackup(header, 'wrong horse battery!')).toBeNull()
    // A changed file fails the integrity check instead of decrypting garbage.
    const data = fromBase64(header.data); data[0] ^= 1
    expect(await openBackup({ ...header, data: toBase64(data) }, 'correct horse battery')).toBeNull()
  })
  it('recognises only well-formed protected files', () => {
    expect(protectedHeader('{"format":"vision-board-backup"}')).toBeNull()
    expect(protectedHeader('{"format":"vision-board-protected-backup","version":1,"salt":"","iv":"","data":"","iterations":5}')).toBeNull()
    expect(protectedHeader('{"format":"vision-board-protected-backup",')).toBeNull()
  })
})

describe('protected backup hardening (review)', () => {
  it('refuses a short passphrase and a file asking for excessive work', async () => {
    await expect(protectBackup('{}', 'short', 100_000)).rejects.toThrow(/12 characters/)
    const file = JSON.parse(await protectBackup('{}', 'correct horse battery', 100_000))
    expect(protectedHeader(JSON.stringify({ ...file, iterations: 5_000_000 }))).toBeNull()
  })
  it('opens with the same passphrase typed in another Unicode form', async () => {
    const file = protectedHeader(await protectBackup('{"ok":1}', 'caf\u00e9 au lait 2027', 100_000))!
    expect(await openBackup(file, 'cafe\u0301 au lait 2027')).toBe('{"ok":1}')
  })
})
