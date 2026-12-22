/** 1 回に変換する大きさ。一度に渡す引数が多すぎるとエラーになるので、分けて変換する */
const CHUNK_SIZE = 0x8000

export function convertBytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + CHUNK_SIZE)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export function convertBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64.replace(/\s+/g, '')), (character) => character.charCodeAt(0))
}

export function convertBase64ToUtf8(base64: string): string {
  return new TextDecoder().decode(convertBase64ToBytes(base64))
}
