/** One-tap reactions offered on every message. */
export const QUICK_REACTIONS = ['👍', '✅', '👀', '🎉', '❤️', '🚀'] as const

/** Small insertable set for the composer (reactions + common dev-chat marks). */
export const COMPOSER_EMOJI = [
  '👍', '👎', '✅', '❌', '👀', '🎉', '🚀', '🔥',
  '❤️', '😄', '😅', '🤔', '🙏', '💡', '⚠️', '🐛',
] as const
