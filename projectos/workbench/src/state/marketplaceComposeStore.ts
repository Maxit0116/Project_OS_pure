import { create } from 'zustand'

interface MarketplaceComposeState {
  prompt: string
  fillNonce: number
  preferInstalled: boolean
  setPrompt: (prompt: string) => void
  fillIfEmpty: (prompt: string) => boolean
}

export const useMarketplaceComposeStore = create<MarketplaceComposeState>((set, get) => ({
  prompt: '',
  fillNonce: 0,
  preferInstalled: false,
  setPrompt: (prompt) => set({ prompt }),
  fillIfEmpty: (prompt) => {
    const text = prompt.trim()
    if (!text) return false
    if (get().prompt.trim()) {
      set({ preferInstalled: true, fillNonce: get().fillNonce + 1 })
      return false
    }
    set({
      prompt: text,
      preferInstalled: true,
      fillNonce: get().fillNonce + 1,
    })
    return true
  },
}))
