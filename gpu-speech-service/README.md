# Mandy's 2027 Serverless GPU Speech Engine (Modal.com)

Runs **Faster-Whisper `large-v3-turbo`** + **Praat (`parselmouth`)** + **Dual US/UK `wav2vec2` IPA Phoneme GOP** on an NVIDIA L4 GPU that sleeps at **0 VND** when idle.

## Deploy in 3 Minutes (From Your Surface Laptop 7)

```powershell
pip install modal
modal setup
cd C:\Users\Mandy\.gemini\antigravity\scratch\advanced-english-v4
modal deploy gpu-speech-service/modal_speech_engine.py
```

When `modal deploy` finishes, it prints your live HTTPS URL, e.g.:
`https://<your-workspace>--mandy-ielts-2027-speech-web-api.modal.run`

Paste that URL into **2027 Lab → Examiner & Azure → Custom GPU (Modal)** (or add `VITE_CUSTOM_GPU_URL=...` to `.env` / GitHub Actions Secrets) and click **Test Connection**!
