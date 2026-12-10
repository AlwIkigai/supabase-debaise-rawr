import { useEffect, useState } from 'react'
import { lobbyPath, type EventRow } from './event-api'

export function publicLobbyUrl(code: string) {
  return new URL(lobbyPath(code), window.location.origin).href
}

export function LobbyQr({ event, size }: { event: EventRow; size: number }) {
  const link = publicLobbyUrl(event.join_code)
  const [image, setImage] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    void import('qrcode').then(({ default: qr }) => qr.toDataURL(link, {
      width: size * 2, margin: 4, errorCorrectionLevel: 'M',
    })).then(
      (url) => { if (current) setImage(url) },
      () => { if (current) setImage('') },
    )
    return () => { current = false }
  }, [link, size])

  if (image === '') return <p role="status">Use the join code {event.join_code} to open this lobby.</p>
  return image && <img src={image} width={size} height={size} alt={`QR code for the ${event.name} lobby`} />
}
