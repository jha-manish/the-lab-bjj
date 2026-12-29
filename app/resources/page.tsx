import Image from 'next/image'
import { pageMetadata } from '@/lib/seo'
import { CHANNELS, VIDEO_SECTIONS } from '@/lib/resources'

export const metadata = pageMetadata({
  title: 'Jiu-Jitsu Video Resources',
  description:
    'Jiu-jitsu videos and YouTube channels for members of The Jiu-Jitsu Lab in Waterloo: fundamentals, no-gi, kids, women’s, competition and mobility.',
  path: '/resources',
})

const jumpLinks = [
  ...VIDEO_SECTIONS.map(s => ({ id: s.id, title: s.title })),
  { id: 'channels', title: 'Channels' },
]

export default function ResourcesPage() {
  return (
    <section className="bg-zinc-950 py-20">
      <div className="max-w-6xl mx-auto px-4">
        <div className="max-w-2xl mb-10">
          <p className="text-teal-400 font-semibold tracking-widest text-sm uppercase mb-4">For Members</p>
          <h1 className="text-5xl font-black mb-6">Video <span className="text-teal-400">Resources</span></h1>
          <p className="text-gray-400 leading-relaxed">
            Videos and YouTube channels to go along with what you learn in class.
            If something doesn&apos;t make sense, bring it to a coach at your next class.
          </p>
        </div>

        <nav aria-label="Resource topics" className="flex flex-wrap gap-2 mb-16">
          {jumpLinks.map(l => (
            <a
              key={l.id}
              href={`#${l.id}`}
              className="border border-white/15 hover:border-teal-500 text-gray-300 hover:text-white text-sm px-4 py-2 rounded-full transition-colors"
            >
              {l.title}
            </a>
          ))}
        </nav>

        {VIDEO_SECTIONS.map(section => (
          <section key={section.id} id={section.id} className="scroll-mt-24 mb-16">
            <h2 className="text-3xl font-black mb-2">{section.title}</h2>
            <p className="text-gray-400 mb-6">{section.intro}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {section.videos.map(v => (
                <a
                  key={v.id}
                  href={`https://www.youtube.com/watch?v=${v.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="group bg-zinc-900 border border-white/10 hover:border-teal-500/40 rounded-xl overflow-hidden transition-colors"
                >
                  <div className="relative aspect-video bg-zinc-800">
                    <Image
                      src={`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`}
                      alt=""
                      fill
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 368px"
                      className="object-cover"
                    />
                    <span className="absolute bottom-2 right-2 bg-black/80 text-white text-xs font-semibold px-1.5 py-0.5 rounded">
                      {v.length}
                    </span>
                  </div>
                  <div className="p-5">
                    <h3 className="font-bold leading-snug mb-1 group-hover:text-teal-300 transition-colors">{v.title}</h3>
                    <p className="text-gray-400 text-sm">{v.channel}</p>
                    <span className="sr-only">(opens YouTube in a new tab)</span>
                  </div>
                </a>
              ))}
            </div>
          </section>
        ))}

        <section id="channels" className="scroll-mt-24">
          <h2 className="text-3xl font-black mb-2">Channels to Follow</h2>
          <p className="text-gray-400 mb-6">For technique, match breakdowns and full matches.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {CHANNELS.map(c => (
              <a
                key={c.handle}
                href={`https://www.youtube.com/@${c.handle}`}
                target="_blank"
                rel="noreferrer"
                className="group bg-zinc-900 border border-white/10 hover:border-teal-500/40 rounded-xl p-5 transition-colors"
              >
                <h3 className="font-bold mb-1 group-hover:text-teal-300 transition-colors">{c.name}</h3>
                <p className="text-gray-400 text-sm leading-relaxed">{c.desc}</p>
                <span className="sr-only">(opens YouTube in a new tab)</span>
              </a>
            ))}
          </div>
          <p className="text-gray-500 text-sm mt-10">
            These videos are made by other coaches and creators, and The Jiu-Jitsu Lab is not affiliated with them.
            Practise new techniques under a coach&apos;s supervision.
          </p>
        </section>
      </div>
    </section>
  )
}
