import type { IconKey } from './types'

export interface Product {
  slug: string
  name: string
  tagline: string
  description: string
  icon: IconKey
  url: string
  urlLabel: string
  image: { src: string; alt: string }
  features: string[]
  audience: string
}

/** Products built and run by Nous Healthcare. */
export const products: Product[] = [
  {
    slug: 'infer-health',
    name: 'Infer Health',
    tagline: 'AI-native ambient EMR for Indian clinics',
    description:
      'Doctors dictate naturally in 15+ Indian languages; Infer transcribes the consultation, extracts the SOAP note and fills every clinical field, alongside OPD queue, lab portal and billing.',
    icon: 'heart',
    url: 'https://inferapp.online',
    urlLabel: 'inferapp.online',
    image: { src: '/case-studies/infer-health.jpg', alt: 'Infer Health EMR showing an AI-extracted SOAP note' },
    features: ['AI Scribe in 15+ Indian languages', 'Structured SOAP notes with ICD codes', 'OPD queue, lab portal and billing', 'ABDM-ready'],
    audience: 'Clinics and hospitals',
  },
  {
    slug: 'careerpilot-ai',
    name: 'CareerPilot AI',
    tagline: 'AI co-pilot for senior tech job search',
    description:
      'Finds new openings every morning, scores each one against your real experience, prepares a tailored resume and cover letter, and tracks every application, recruiter and interview. You approve every step.',
    icon: 'briefcase',
    url: 'https://careerpilot.noushealthcare.online',
    urlLabel: 'careerpilot.noushealthcare.online',
    image: { src: '/product-shots/careerpilot.jpg', alt: 'CareerPilot AI overview dashboard with job matches and applications' },
    features: [
      'Daily job discovery and 6-factor AI match scoring',
      'Tailored, fact-checked resumes and cover letters',
      'Application tracker, recruiter outreach and Interview Coach',
      'Shortlists and reminders by email and Telegram',
    ],
    audience: 'Experienced engineers and tech leaders',
  },
  {
    slug: 'beyondlife',
    name: 'BeyondLife',
    tagline: 'Keep a loved one’s words and voice close',
    description:
      'A private family vault for a loved one’s chats, voice notes and photos, with a clearly labelled AI recreation built only from the memories your family shares. Talk by text or voice in English, Hindi or Hinglish.',
    icon: 'users',
    url: 'https://beyondlife.family',
    urlLabel: 'beyondlife.family',
    image: { src: '/product-shots/beyondlife.jpg', alt: 'BeyondLife app: onboarding, a loved one’s profile, and a Hinglish chat with the AI recreation' },
    features: [
      'Memory vault for chats, voice notes and photos',
      'Chat and voice calls, always labelled as AI',
      'Family members add and approve memories',
      'Remembrance days with reminders; consent verified before voice',
    ],
    audience: 'Families remembering someone they love',
  },
  {
    slug: 'storysparkle',
    name: 'StorySparkle',
    tagline: 'Bedtime stories starring your child',
    description:
      'Writes a new, gently illustrated bedtime story with your child as the hero. Pick a value like kindness or bravery, a place and up to three companions; every story ends calmly, ready for sleep.',
    icon: 'pen',
    url: 'https://apps.apple.com/in/app/storysparkle-bedtime-stories/id6814611907',
    urlLabel: 'the App Store',
    image: { src: '/product-shots/storysparkle.jpg', alt: 'StorySparkle app: child profile, picking a theme, and choosing story companions' },
    features: [
      'Personalised, illustrated stories in English or Hindi',
      'Read-aloud narration with a sleep timer',
      'Word of the story and a short quiz after each tale',
      'Parent dashboard and story library',
    ],
    audience: 'Parents of young children',
  },
  {
    slug: 'gamestera',
    name: 'GameStera',
    tagline: 'AI coach and streaming studio for mobile games',
    description:
      'Analyses your matches and gives an AI-written debrief after every game, with training drills, automatic highlights and live streaming to YouTube, Facebook, Twitch or any RTMP server.',
    icon: 'target',
    url: 'https://gamestera.beyondlife.family',
    urlLabel: 'gamestera.beyondlife.family',
    image: { src: '/product-shots/gamestera.jpg', alt: 'GameStera app: performance dashboard, AI match report and highlights' },
    features: [
      'AI coach’s debrief after every match',
      'Performance trends and training drills',
      'Automatic highlights and clips',
      'Live streaming to YouTube, Facebook, Twitch or RTMP',
    ],
    audience: 'Mobile gamers who want to improve',
  },
]
