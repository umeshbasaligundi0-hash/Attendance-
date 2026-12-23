import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.use(express.json({ limit: '16mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface EnrolledStudentPayload {
  id: string;
  name: string;
  rollNumber: string;
  photoBase64: string;
  photoMimeType?: string;
}

const VALID_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function sanitizeMime(mime?: string): string {
  if (mime && VALID_MIME_TYPES.has(mime.toLowerCase())) {
    return mime.toLowerCase();
  }
  return 'image/jpeg';
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/recognize-faces', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Face recognition service is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const body = req.body as {
    imageBase64?: unknown;
    mimeType?: unknown;
    students?: unknown;
  };

  if (typeof body?.imageBase64 !== 'string' || body.imageBase64.length < 32) {
    res.status(400).json({ error: 'A valid target image is required for face detection.' });
    return;
  }

  if (body.imageBase64.length > 8_000_000) {
    res.status(413).json({ error: 'Target image is too large. Please capture or upload a smaller image.' });
    return;
  }

  const rawStudents = Array.isArray(body.students) ? body.students : [];
  const students: EnrolledStudentPayload[] = rawStudents
    .filter(
      (s): s is EnrolledStudentPayload =>
        !!s &&
        typeof (s as EnrolledStudentPayload).id === 'string' &&
        typeof (s as EnrolledStudentPayload).name === 'string' &&
        typeof (s as EnrolledStudentPayload).rollNumber === 'string' &&
        typeof (s as EnrolledStudentPayload).photoBase64 === 'string' &&
        (s as EnrolledStudentPayload).photoBase64.length > 32 &&
        (s as EnrolledStudentPayload).photoBase64.length < 60_000
    )
    .slice(0, 24);

  if (students.length === 0) {
    res.status(400).json({
      error: 'No enrolled student face photos found in this class. Enroll at least one student first.',
    });
    return;
  }

  const targetMime = sanitizeMime(typeof body.mimeType === 'string' ? body.mimeType : undefined);

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [
    {
      type: 'text',
      text: 'TARGET_FRAME: Detect every clearly visible human face in this image and return normalized bounding boxes [ymin, xmin, ymax, xmax] scaled from 0 to 1000.',
    },
    {
      type: 'image',
      mime_type: targetMime,
      data: body.imageBase64,
    },
    {
      type: 'text',
      text: `REFERENCE_ROSTER: Compare each detected face in TARGET_FRAME against the following ${students.length} enrolled students. Match a face ONLY when facial structure clearly corresponds to the reference photo; otherwise set matchedStudentId to "unmatched" and confidence to "low".`,
    },
  ];

  for (const student of students) {
    inputBlocks.push({
      type: 'text',
      text: `STUDENT id="${student.id}" name="${student.name}" roll="${student.rollNumber}"`,
    });
    inputBlocks.push({
      type: 'image',
      mime_type: sanitizeMime(student.photoMimeType),
      data: student.photoBase64,
    });
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: inputBlocks,
      system_instruction:
        'You are a careful classroom attendance face-detection and visual verification engine. ' +
        'For TARGET_FRAME, detect every real human face present. Estimate tight bounding boxes [ymin, xmin, ymax, xmax] as integers between 0 and 1000. ' +
        'Match each detected face only to the exact STUDENT id from REFERENCE_ROSTER whose facial features match. ' +
        'Never invent student IDs. If a face does not clearly match any enrolled student, return matchedStudentId: "unmatched". ' +
        'If no human faces are visible in TARGET_FRAME, return an empty faces array.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            faces: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  box: {
                    type: 'array',
                    items: { type: 'integer' },
                    description: 'Normalized [ymin, xmin, ymax, xmax] coordinates between 0 and 1000.',
                  },
                  matchedStudentId: {
                    type: 'string',
                    description: 'Exact student id from REFERENCE_ROSTER or "unmatched".',
                  },
                  confidence: {
                    type: 'string',
                    enum: ['high', 'medium', 'low'],
                  },
                  note: {
                    type: 'string',
                    description: 'Brief visual matching note (max 12 words).',
                  },
                },
                required: ['box', 'matchedStudentId', 'confidence', 'note'],
              },
            },
          },
          required: ['faces'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{"faces":[]}';
    let parsed: { faces?: Array<{ box?: number[]; matchedStudentId?: string; confidence?: string; note?: string }> } = {
      faces: [],
    };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      res.status(502).json({ error: 'Unable to parse face detection response. Please try again.' });
      return;
    }

    const allowedIds = new Set(students.map((s) => s.id));
    const studentMap = new Map(students.map((s) => [s.id, s]));

    const faces = (Array.isArray(parsed.faces) ? parsed.faces : []).map((face) => {
      const box = Array.isArray(face.box) && face.box.length === 4
        ? face.box.map((n) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))))
        : [120, 220, 880, 780];
      const matchedId =
        typeof face.matchedStudentId === 'string' && allowedIds.has(face.matchedStudentId)
          ? face.matchedStudentId
          : 'unmatched';
      const student = matchedId !== 'unmatched' ? studentMap.get(matchedId) : undefined;
      const confidence =
        face.confidence === 'high' || face.confidence === 'medium' || face.confidence === 'low'
          ? face.confidence
          : 'low';

      return {
        box,
        matchedStudentId: matchedId,
        studentName: student?.name ?? 'Unrecognized face',
        rollNumber: student?.rollNumber ?? '',
        confidence,
        note: typeof face.note === 'string' ? face.note.slice(0, 120) : '',
      };
    });

    res.json({
      faces,
      analyzedEnrolledCount: students.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Face detection request failed.';
    const lower = message.toLowerCase();
    if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
      res.status(403).json({
        error: 'Gemini API key issue detected. Please verify GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      res.status(429).json({
        error: 'Rate limit reached for face detection. Please wait a moment and try again.',
      });
      return;
    }
    res.status(502).json({ error: message });
  }
});

app.post('/api/detect-face', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Face detection service is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const body = req.body as {
    imageBase64?: unknown;
    mimeType?: unknown;
  };

  if (typeof body?.imageBase64 !== 'string' || body.imageBase64.length < 32) {
    res.status(400).json({ error: 'Please capture or upload a clear face photo.' });
    return;
  }

  if (body.imageBase64.length > 8_000_000) {
    res.status(413).json({ error: 'Image is too large. Please try a smaller photo.' });
    return;
  }

  const mimeType = sanitizeMime(typeof body.mimeType === 'string' ? body.mimeType : undefined);

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'text',
          text: 'Inspect this student registration portrait. Count how many clearly visible real human faces appear, and return the bounding box [ymin, xmin, ymax, xmax] (0 to 1000) of the main face if present.',
        },
        {
          type: 'image',
          mime_type: mimeType,
          data: body.imageBase64,
        },
      ],
      system_instruction:
        'You are a strict student registration face-detection validator. ' +
        'Count only clearly visible real human faces (ignore cartoons, empty rooms, or obscured silhouettes). ' +
        'Set clearQuality true only when exactly one face is clearly visible, front-facing or slightly angled, and reasonably lit.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            faceCount: { type: 'integer' },
            clearQuality: { type: 'boolean' },
            box: {
              type: 'array',
              items: { type: 'integer' },
              description: 'Normalized [ymin, xmin, ymax, xmax] between 0 and 1000 for the main face, or empty array.',
            },
            message: {
              type: 'string',
              description: 'Short user-friendly feedback (max 16 words).',
            },
          },
          required: ['faceCount', 'clearQuality', 'box', 'message'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    let parsed: {
      faceCount?: number;
      clearQuality?: boolean;
      box?: number[];
      message?: string;
    };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      res.status(502).json({ error: 'Unable to read face detection result. Please try again.' });
      return;
    }

    const faceCount = Math.max(0, Math.round(Number(parsed.faceCount) || 0));
    const clearQuality = Boolean(parsed.clearQuality);
    const singleFaceValid = faceCount === 1 && clearQuality;
    const box =
      Array.isArray(parsed.box) && parsed.box.length === 4
        ? parsed.box.map((n) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))))
        : null;

    let message = typeof parsed.message === 'string' ? parsed.message.slice(0, 140) : '';
    if (!message) {
      message =
        faceCount === 0
          ? 'No clear face detected. Please face the camera in good lighting.'
          : faceCount > 1
            ? 'Multiple faces detected. Only one student should be in the frame.'
            : singleFaceValid
              ? 'Face detected clearly and ready to save.'
              : 'Face is unclear or poorly lit. Please retake your photo.';
    }

    res.json({
      faceCount,
      clearQuality,
      singleFaceValid,
      box,
      message,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Face detection failed.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/verify-student-face', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Face verification service is not configured. Check GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const body = req.body as {
    liveImageBase64?: unknown;
    liveMimeType?: unknown;
    referenceImageBase64?: unknown;
    referenceMimeType?: unknown;
    studentName?: unknown;
    usn?: unknown;
  };

  if (
    typeof body?.liveImageBase64 !== 'string' ||
    body.liveImageBase64.length < 32 ||
    typeof body?.referenceImageBase64 !== 'string' ||
    body.referenceImageBase64.length < 32
  ) {
    res.status(400).json({ error: 'Both a live camera image and registered reference portrait are required.' });
    return;
  }

  if (body.liveImageBase64.length > 8_000_000 || body.referenceImageBase64.length > 100_000) {
    res.status(413).json({ error: 'One of the images exceeds the allowed size limit.' });
    return;
  }

  const liveMime = sanitizeMime(typeof body.liveMimeType === 'string' ? body.liveMimeType : undefined);
  const refMime = sanitizeMime(typeof body.referenceMimeType === 'string' ? body.referenceMimeType : undefined);
  const safeName = typeof body.studentName === 'string' ? body.studentName.slice(0, 100) : 'Student';
  const safeUsn = typeof body.usn === 'string' ? body.usn.slice(0, 32) : '';

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'text',
          text: `REFERENCE_PORTRAIT (registered identity for ${safeName}${safeUsn ? `, USN ${safeUsn}` : ''}):`,
        },
        {
          type: 'image',
          mime_type: refMime,
          data: body.referenceImageBase64,
        },
        {
          type: 'text',
          text: 'LIVE_CHECKIN_FRAME: Determine if the single person in LIVE_CHECKIN_FRAME is the EXACT same person as REFERENCE_PORTRAIT. Compare eyes, eyebrows, nose, jawline, mouth, skin tone/lighting, and overall facial proportions. Be strict: if there is no clear face, multiple faces, or any doubt they are different people, set matched to false and explicitly list what does not match in mismatchedFields.',
        },
        {
          type: 'image',
          mime_type: liveMime,
          data: body.liveImageBase64,
        },
      ],
      system_instruction:
        'You are a strict 1:1 biometric attendance verification engine. ' +
        'Compare REFERENCE_PORTRAIT and LIVE_CHECKIN_FRAME carefully. ' +
        'Only return matched: true with confidence "high" or "medium" when facial features clearly belong to the same person. ' +
        'If it is a different person, heavily obscured, multiple faces, or no face is detected, return matched: false, confidence "low", ' +
        'a clear plain-English reason (max 24 words) explaining specifically what does not match, ' +
        'and a mismatchedFields array listing each specific mismatch (e.g. "Eyes & eyebrows", "Nose shape", "Jawline & face shape", "Mouth & chin", "No face detected", "Multiple faces detected", "Poor lighting / obscured face"). ' +
        'When matched is true, return an empty mismatchedFields array.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            faceDetected: { type: 'boolean' },
            matched: { type: 'boolean' },
            confidence: {
              type: 'string',
              enum: ['high', 'medium', 'low'],
            },
            box: {
              type: 'array',
              items: { type: 'integer' },
              description: 'Normalized [ymin, xmin, ymax, xmax] for the live face, or empty array.',
            },
            reason: {
              type: 'string',
              description: 'Clear explanation of match or specifically what does not match (max 24 words).',
            },
            mismatchedFields: {
              type: 'array',
              items: { type: 'string' },
              description: 'List of specific facial features or capture issues that did not match. Empty when matched is true.',
            },
          },
          required: ['faceDetected', 'matched', 'confidence', 'box', 'reason', 'mismatchedFields'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    let parsed: {
      faceDetected?: boolean;
      matched?: boolean;
      confidence?: string;
      box?: number[];
      reason?: string;
      mismatchedFields?: unknown[];
    };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      res.status(502).json({ error: 'Unable to parse verification result. Please try again.' });
      return;
    }

    const faceDetected = Boolean(parsed.faceDetected);
    const confidence =
      parsed.confidence === 'high' || parsed.confidence === 'medium' || parsed.confidence === 'low'
        ? parsed.confidence
        : 'low';
    const matched =
      faceDetected &&
      Boolean(parsed.matched) &&
      (confidence === 'high' || confidence === 'medium');
    const box =
      Array.isArray(parsed.box) && parsed.box.length === 4
        ? parsed.box.map((n) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))))
        : null;
    const mismatchedFields = matched
      ? []
      : Array.isArray(parsed.mismatchedFields)
        ? parsed.mismatchedFields
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim().slice(0, 60))
            .slice(0, 6)
        : [];
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 180)
        : matched
          ? 'Your face and registered details match.'
          : 'Face does not match your registered portrait.';

    res.json({
      faceDetected,
      matched,
      confidence,
      box,
      reason,
      mismatchedFields:
        !matched && mismatchedFields.length === 0
          ? [faceDetected ? 'Facial features do not match registered photo' : 'No clear face detected in camera frame']
          : mismatchedFields,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Face verification failed.';
    res.status(502).json({ error: message });
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Attendance platform server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
