import { spawnSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export const lines = value =>
  (value ?? '')
    .split(/\r?\n/)
    .map(item => item.trim())
    .filter(Boolean)

const stable = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const release = /^(v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:-[A-Za-z0-9.-]+)?$/

function compareVersions(left, right) {
  for (let part = 1; part <= 3; part++) {
    const difference = BigInt(left[part]) - BigInt(right[part])

    if (difference !== 0n) {
      return difference > 0n ? 1 : -1
    }
  }

  return 0
}

function capture(program, args) {
  const result = spawnSync(program, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  return result.status === 0 ? result.stdout.trim() : null
}

function earlierTags(env) {
  const count = Number(env.DICTASSET_HISTORY_COUNT || '2')

  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error('history-count must be a non-negative integer')
  }

  if (count === 0) {
    return []
  }

  const explicit = env.DICTASSET_RELEASE_TAG
  const current =
    explicit ||
    (env.GITHUB_REF_TYPE === 'tag' && env.GITHUB_REF_NAME) ||
    capture('git', ['describe', '--tags', '--exact-match', 'HEAD'])
  const version = release.exec(current ?? '')

  if (!version) {
    if (explicit) {
      throw new Error('release-tag must be vX.Y.Z with an optional prerelease suffix')
    }

    console.warn(
      'dictasset: current release tag unavailable, skipping older-tag image discovery',
    )
    return []
  }

  const base = stable.exec(version[1])
  const tags = capture('git', ['tag', '--list', 'v*'])
  const previous = lines(tags)
    .map(tag => stable.exec(tag))
    .filter(tag => tag && compareVersions(tag, base) < 0)

  if (!previous.length) {
    console.warn('dictasset: no older stable tags in the checkout')
  }

  return previous
    .sort((left, right) => compareVersions(right, left))
    .slice(0, count)
    .map(tag => tag[0])
}

function checkImage(ref) {
  // Docker validates its full reference grammar. Reject options, whitespace,
  // URL syntax, and userinfo before passing a configured reference to it.
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*(?:@sha256:[0-9a-f]{64})?$/.test(ref) ||
    ref.includes('//') ||
    ref.includes('..')
  ) {
    throw new Error('Invalid OCI image reference')
  }
}

export function imageHistory(env) {
  const images = lines(env.DICTASSET_PREVIOUS_IMAGES)
  const repo = env.DICTASSET_IMAGE

  if (repo) {
    checkImage(repo)

    if (repo.includes('@') || repo.split('/').at(-1).includes(':')) {
      throw new Error('image must be a repository without a tag')
    }

    images.push(...earlierTags(env).map(tag => repo + ':' + tag))
  }

  for (const ref of images) {
    checkImage(ref)
  }

  return [...new Set(images)]
}

export async function extractImages(images, imagePath, scratch) {
  if (!images.length) {
    return []
  }

  // oxlint-disable-next-line no-control-regex -- Container paths must reject ASCII C0 controls.
  const invalidPathCharacter = /[\x00-\x1f\\]/

  if (
    typeof imagePath !== 'string' ||
    !imagePath.startsWith('/') ||
    invalidPathCharacter.test(imagePath) ||
    imagePath.split('/').some(part => part === '..' || part === '.')
  ) {
    throw new Error('image-path must be an absolute directory inside the release image')
  }

  const paths = []

  for (const [index, image] of images.entries()) {
    const container = capture('docker', ['create', '--pull=missing', image, '/bin/true'])

    if (!container || !/^[a-f0-9]{12,64}$/.test(container)) {
      console.warn('dictasset: previous image unavailable, skipping ' + image)
      continue
    }

    try {
      const target = join(scratch, String(index))
      await mkdir(target)
      const source = container + ':' + imagePath.replace(/\/+$/, '') + '/.'

      if (capture('docker', ['cp', source, target]) === null) {
        console.warn('dictasset: web directory unavailable in ' + image)
        continue
      }

      paths.push(target)
    } finally {
      if (capture('docker', ['rm', '-v', container]) === null) {
        console.warn('dictasset: temporary container cleanup failed for ' + image)
      }
    }
  }

  return paths
}
