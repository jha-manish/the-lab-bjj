// The videos and channels on /resources. To add a video, copy the id from its
// YouTube address (youtube.com/watch?v=<id>) into the section it belongs in.

export type Video = {
  id: string
  title: string
  channel: string
  length: string
}

export type VideoSection = {
  id: string
  title: string
  intro: string
  videos: Video[]
}

export type Channel = {
  handle: string
  name: string
  desc: string
}

export const VIDEO_SECTIONS: VideoSection[] = [
  {
    id: 'new',
    title: 'New to Jiu-Jitsu',
    intro: 'Start here if you are in your first few months.',
    videos: [
      { id: 'khd9tFAyIyQ', title: 'What to Focus On as a New White Belt', channel: 'Chewjitsu', length: '6:18' },
      { id: 'REFdmhRCsSQ', title: '15 Unwritten Rules Every Beginner Needs to Know', channel: 'Keenan Cornelius', length: '23:04' },
      { id: '-shq5oDSCs4', title: 'How to Tie Your Belt', channel: 'Gracie Jiu-jitsu Academy', length: '9:27' },
    ],
  },
  {
    id: 'fundamentals',
    title: 'Fundamentals',
    intro: 'Movement, escapes, guard and passing.',
    videos: [
      { id: '4fyMiLey6rI', title: 'Make Your Hip Escape (Shrimp) Unstoppable', channel: 'Bernardo Faria BJJ Fanatics', length: '7:34' },
      { id: 'S_vtppaNxoc', title: 'Ways Out of Side Control, Scarf & Knee on Belly', channel: 'Knight Jiu-Jitsu', length: '14:04' },
      { id: 'Z_FBT8ZDSmo', title: 'Easy to Use Entire Closed Guard System', channel: 'JonThomasBJJ', length: '8:18' },
      { id: 'aC_6P_pp-0I', title: 'Fundamentals of the Butterfly Sweep', channel: 'Absolute MMA St Kilda', length: '6:29' },
      { id: 'GCWfLiI51ds', title: 'Understanding Guard Passing: Concepts & Heuristics', channel: 'Absolute MMA St Kilda', length: '31:19' },
      { id: 'j5RaxEV9fx8', title: 'The Three Most Critical Concepts of BJJ', channel: 'Stephan Kesting', length: '11:42' },
    ],
  },
  {
    id: 'no-gi',
    title: 'No-Gi',
    intro: 'Guard and passing without gi grips.',
    videos: [
      { id: 'Zp9O6YpHKeE', title: '5 Tips to Pass Any Guard No-Gi', channel: 'Bernardo Faria BJJ Fanatics', length: '8:07' },
      { id: '58ItAArEM4s', title: 'No-Gi Pendulum Sweep and Armbar from Closed Guard', channel: 'Absolute MMA St Kilda', length: '6:24' },
      { id: '8sldjUQ2uwo', title: 'How to Climb the Legs in No-Gi', channel: 'Absolute MMA St Kilda', length: '8:03' },
    ],
  },
  {
    id: 'women',
    title: "Women's Jiu-Jitsu",
    intro: 'Advice from women who train, plus self-defence.',
    videos: [
      { id: 'We_LTbJQc7E', title: '12 Things I Wish I Knew Before Starting Jiu-Jitsu', channel: 'Sarah Hilliard', length: '13:03' },
      { id: 'Eo_ePVuaNMI', title: 'Advice for Women Starting BJJ from a Purple Belt & Gym Owner', channel: 'Chewjitsu', length: '9:40' },
      { id: 'pndPbpHLpos', title: "Women's Self-Defense That Actually Works", channel: 'GracieBreakdown', length: '6:35' },
    ],
  },
  {
    id: 'kids',
    title: 'Kids & Parents',
    intro: 'Games and drills for parents and kids to do together at home.',
    videos: [
      { id: 'QPy386CpuQg', title: 'How to Practice Jiu-Jitsu with Your Kids', channel: 'JIU JITSU MODERN', length: '22:09' },
      { id: 'Jye11m4rZzY', title: 'How to Teach Guard to Kids: Fun Drills & Games', channel: 'JIU JITSU MODERN', length: '20:42' },
      { id: 'HdcFfsemuoE', title: '10 Solo Drills for Beginners and Kids', channel: 'Erika Dawn', length: '9:08' },
    ],
  },
  {
    id: 'competition',
    title: 'Competing',
    intro: 'Getting ready for a first tournament. Rules change, so check the current rulebook for your event.',
    videos: [
      { id: 'qrItcRRlBg0', title: '3 Essential Things to Know for Your First Competition', channel: 'Chewjitsu', length: '6:48' },
      { id: 'cUiyPOrOpvE', title: 'Tournament Game Plan for White & Blue Belts', channel: 'Jordan Teaches Jiujitsu', length: '10:58' },
      { id: 'kT07L91BUHc', title: 'BJJ Point System: The Basics', channel: 'Gracie Barra Ste-Anne-de-Bellevue', length: '6:04' },
    ],
  },
  {
    id: 'mobility',
    title: 'Mobility & Recovery',
    intro: 'Routines for rest days and after class.',
    videos: [
      { id: 'vMMbHjoCgoE', title: '30-Minute Flexibility Routine (Follow Along)', channel: 'Tom Merrick', length: '29:33' },
      { id: '6x6-cIGmGhI', title: '15-Minute BJJ Mobility Workout (Follow Along)', channel: 'Bulletproof For BJJ', length: '17:29' },
      { id: '068BKniAY3U', title: '5 Stretches to Improve Your Guard', channel: 'Absolute MMA St Kilda', length: '7:08' },
    ],
  },
]

export const CHANNELS: Channel[] = [
  { handle: 'Chewjitsu', name: 'Chewjitsu', desc: 'Advice on training and improving, on and off the mat.' },
  { handle: 'KnightJiuJitsu', name: 'Knight Jiu-Jitsu', desc: 'Technique for sport and self-defence from black belt Eli Knight.' },
  { handle: 'JonThomasBJJ', name: 'Jon Thomas BJJ', desc: 'Techniques and breakdowns that hold up in sparring and competition.' },
  { handle: 'AbsoluteMMAStKilda', name: 'Absolute MMA St Kilda', desc: 'Technique and narrated rolling from Lachlan Giles’ home gym in Melbourne.' },
  { handle: 'StephanKesting', name: 'Stephan Kesting', desc: 'Clear explanations of positions and core concepts.' },
  { handle: 'BernardoFariaBJJ', name: 'Bernardo Faria', desc: 'Technique with guest coaches, and tips for older grapplers.' },
  { handle: 'JordanTeachesJiujitsu', name: 'Jordan Teaches Jiujitsu', desc: 'Lessons and competition advice for newer belts.' },
  { handle: 'LIMIBJJ', name: 'Less Impressed More Involved', desc: 'Match analysis showing why top competitors’ games work.' },
  { handle: 'FloGrappling', name: 'FloGrappling', desc: 'Full matches, highlights and event coverage.' },
  { handle: 'ibjjf', name: 'IBJJF', desc: 'The official channel of the main gi and no-gi tournament circuit.' },
  { handle: 'adcc-official', name: 'ADCC', desc: 'Highlights and rules from the biggest no-gi event.' },
]
