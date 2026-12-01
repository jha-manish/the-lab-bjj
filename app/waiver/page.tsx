import type { Metadata } from 'next'
import WaiverSignForm from '@/components/WaiverSignForm'

export const metadata: Metadata = {
  title: 'Waiver',
  description: 'Sign your liability waiver for The Jiu-Jitsu Lab in Waterloo, ON.',
  alternates: { canonical: 'https://labjiujitsu.com/waiver' },
  robots: { index: false, follow: true },
}

export default function WaiverPage() {
  return (
    <section className="bg-zinc-950 py-20">
      <div className="max-w-2xl mx-auto px-4">
        <p className="text-teal-400 font-semibold tracking-widest text-sm uppercase mb-4">The Jiu-Jitsu Lab</p>
        <h1 className="text-5xl font-black mb-4">
          Sign Your <span className="text-teal-400">Waiver</span>
        </h1>
        <p className="text-gray-300 text-lg mb-10 leading-relaxed">
          Everyone who trains needs a signed waiver on file. Parents and guardians sign for kids under 18. Booking a free
          trial or signing up for a membership online? The waiver is part of that, so you don&apos;t need this page.
        </p>
        <WaiverSignForm />
      </div>
    </section>
  )
}
