import { ImageResponse } from 'next/og'
import { CAMPAIGN } from '@/lib/config'

export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: 80,
          background: '#f6f6f4',
          color: '#0e0e10',
          fontFamily: 'Inter, system-ui, sans-serif',
        }}
      >
        <div style={{ display: 'flex', fontSize: 28, letterSpacing: -0.5, opacity: 0.6 }}>
          {CAMPAIGN.teamName}
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 16,
            fontSize: 72,
            fontWeight: 800,
            letterSpacing: -2,
            lineHeight: 1.05,
          }}
        >
          Put your logo on our kit.
        </div>
        <div style={{ display: 'flex', marginTop: 24, fontSize: 28, opacity: 0.7 }}>
          Live auction · goal {`£${CAMPAIGN.goalGBP.toLocaleString('en-GB')}`}
        </div>
      </div>
    ),
    size,
  )
}
