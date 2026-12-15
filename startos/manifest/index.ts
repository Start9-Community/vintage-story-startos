import { setupManifest } from '@start9labs/start-sdk'
import { long, short } from './i18n'

export const manifest = setupManifest({
  id: 'vintage-story',
  title: 'Vintage Story',
  // The game server is proprietary software by Anego Studios.
  license: 'LicenseRef-Proprietary',
  packageRepo: 'https://github.com/Start9-Community/vintage-story-startos',
  upstreamRepo: 'https://www.vintagestory.at/',
  marketingUrl: 'https://www.vintagestory.at/',
  donationUrl: null,
  description: { short, long },
  volumes: ['main'],
  // Lets users grant drives or network shares, for world copies (Copy World,
  // Import World).
  sharedVolumes: true,
  images: {
    'vintage-story': {
      // Built from ./Dockerfile: Microsoft's .NET runtime plus the official
      // server download. Anego Studios publishes a Linux server for x64 only.
      source: { dockerBuild: {} },
      arch: ['x86_64'],
    },
  },
})
