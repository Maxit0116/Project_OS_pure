import { create } from 'zustand'

interface LiveQuickCardState {
  /** React Flow node id whose live activity companion card is currently open. At most one. */
  openNodeId: string | null
  toggle: (nodeId: string) => void
  close: () => void
}

export const useLiveQuickCardStore = create<LiveQuickCardState>((set) => ({
  openNodeId: null,
  toggle: (nodeId) =>
    set((state) => ({ openNodeId: state.openNodeId === nodeId ? null : nodeId })),
  close: () => set({ openNodeId: null }),
}))
