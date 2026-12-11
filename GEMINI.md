# Sonora（声澜） — Engineering & UX Rules

1. **Product-First Subtraction**: Always design from the user's primary end-to-end task. Consolidate and subtract before adding new tabs, modals, or buttons.
2. **Single Source of Truth**: Keep ONE global engine switcher, ONE unified audio player, and ONE place per setting. Never duplicate controls across pages or popups.
3. **No Disappearing Workflows**: Never trap core generative or audition flows inside modals that close on submit. Outputs must appear immediately in-place with a visible, playable audio control.
4. **Engine-Voice Compatibility**: Keep voice lists, parameters, and UI controls synchronized with the active engine so incompatible combinations cannot be selected accidentally.
5. **Fail Loudly & Verify End-to-End**: Never silently swallow backend or ASR errors; surface clear messages and verify every workflow live end-to-end (including zero missing DOM IDs) before reporting completion.
