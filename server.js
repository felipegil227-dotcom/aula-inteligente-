
import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import rateLimit from 'express-rate-limit';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.GEMINI_MODEL || 'gemini-3-flash-preview';
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'books.json');
const GRADES_FILE = path.join(DATA_DIR, 'grades.json');

await fs.mkdir(DATA_DIR, { recursive: true });
await fs.mkdir(UPLOAD_DIR, { recursive: true });
if (!existsSync(DB_FILE)) await fs.writeFile(DB_FILE, '[]', 'utf8');
if (!existsSync(GRADES_FILE)) await fs.writeFile(GRADES_FILE, '[]', 'utf8');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use('/uploads', express.static(UPLOAD_DIR, {
  fallthrough: false,
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
}));
app.use(express.static(path.join(__dirname, 'public')));

const geminiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiadas consultas seguidas. Espera un minuto e inténtalo de nuevo.' }
});

const uploadLimiter = rateLimit({
  windowMs: 60_000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Se alcanzó el límite temporal de publicaciones. Intenta más tarde.' }
});

const youtubeLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Se alcanzó el límite temporal de búsquedas de videos. Intenta más tarde.' }
});


// Extrae el tema principal para buscarlo en YouTube.
// Gemini debe devolver un máximo de cinco palabras.
async function extractYouTubeKeywords(instruction, ai) {
  const extractionPrompt = `
Extrae únicamente el tema principal de esta instrucción para buscar videos educativos en YouTube.

Reglas obligatorias:
- Responde solo con palabras clave del tema.
- No escribas explicaciones, comillas ni viñetas.
- Máximo 5 palabras.
- Elimina verbos e instrucciones como "explícame", "enséñame",
  "recomiéndame", "busca", "dame", "con ejemplos" y "videos educativos".
- Conserva el nombre específico del tema o asignatura.
- Si hay un título de libro o tema entre comillas, priorízalo.

Instrucción: ${instruction}

Tema:
`.trim();

  try {
    const result = await ai.models.generateContent({
      model: MODEL,
      contents: extractionPrompt,
      config: {
        temperature: 0,
        maxOutputTokens: 40
      }
    });

    let keywords = String(result.text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`]+$/g, '')
      .replace(/[“”"'`]/g, '')
      .replace(/^(tema|palabras clave|búsqueda)\s*:\s*/i, '')
      .replace(/[.,;:!?()[\]{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Limita la búsqueda a cinco palabras como máximo.
    keywords = keywords
      .split(' ')
      .filter(Boolean)
      .slice(0, 5)
      .join(' ');

    if (keywords) return keywords;

  } catch (error) {
    console.error(
      'YouTube keyword extraction error:',
      error?.message || error
    );
  }

  // Respaldo local si Gemini no responde.
  const stopWords = new Set([
    'explicame', 'explícame', 'explica', 'explicar',
    'ensename', 'enséñame', 'enseña', 'ensena',
    'recomiendame', 'recomiéndame', 'recomienda',
    'recomendar', 'busca', 'buscar', 'dame',
    'quiero', 'necesito', 'por', 'favor',
    'los', 'las', 'el', 'la', 'un', 'una',
    'de', 'del', 'con', 'para', 'sobre', 'y', 'en',
    'videos', 'video', 'educativos', 'educativo',
    'ejemplos', 'practicos', 'prácticos',
    'practico', 'práctico', 'principales',
    'tema', 'temas'
  ]);

  const cleaned = instruction
    .replace(/[“”"'`]/g, ' ')
    .replace(/[.,;:!?()[\]{}]/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/\s+/)
    .filter(word => word && !stopWords.has(word.toLowerCase()));

  return cleaned.slice(0, 5).join(' ') ||
    instruction.trim().split(/\s+/).slice(0, 5).join(' ');
}


async function readBooks() {
  try {
    return JSON.parse(await fs.readFile(DB_FILE, 'utf8'));
  } catch {
    throw new Error('No se pudo leer el catálogo. Revisa data/books.json.');
  }
}

async function writeBooks(books) {
  const tmp = `${DB_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(books, null, 2), 'utf8');
  await fs.rename(tmp, DB_FILE);
}

async function readGrades() {
  try {
    return JSON.parse(await fs.readFile(GRADES_FILE, 'utf8'));
  } catch {
    throw new Error('No se pudo leer data/grades.json.');
  }
}

async function writeGrades(grades) {
  const tmp = `${GRADES_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(grades, null, 2), 'utf8');
  await fs.rename(tmp, GRADES_FILE);
}


const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, `${randomUUID()}.pdf`)
});

const upload = multer({
  storage,
  limits: {
    fileSize: 40 * 1024 * 1024,
    files: 1
  },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' &&
      path.extname(file.originalname).toLowerCase() === '.pdf';

    cb(isPdf ? null : new Error('Solo se permiten archivos PDF.'), isPdf);
  }
});


app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    model: MODEL
  });
});


app.get('/api/books', async (_req, res, next) => {
  try {
    const books = await readBooks();

    res.json({
      books: books.sort(
        (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
      )
    });
  } catch (error) {
    next(error);
  }
});


app.post('/api/books', uploadLimiter, upload.single('file'), async (req, res, next) => {
  if (!req.file) {
    return res.status(400).json({
      error: 'Selecciona un archivo PDF.'
    });
  }

  try {
    const title = String(req.body.title || '').trim().slice(0, 120);
    const category = String(req.body.category || 'Subidos').trim();

    const allowedCategories = [
      'Matemáticas',
      'Historia de México',
      'Ciencias',
      'Tecnología',
      'Humanidades',
      'Subidos'
    ];

    const author = String(req.body.author || 'Comunidad escolar')
      .trim()
      .slice(0, 100);

    const summary = String(
      req.body.summary || 'Libro compartido por la comunidad escolar.'
    ).trim().slice(0, 300);

    if (!title) {
      await fs.unlink(req.file.path).catch(() => {});
      return res.status(400).json({
        error: 'Escribe el título del libro.'
      });
    }

    if (!allowedCategories.includes(category)) {
      await fs.unlink(req.file.path).catch(() => {});
      return res.status(400).json({
        error: 'La categoría seleccionada no es válida.'
      });
    }

    const book = {
      id: randomUUID(),
      title,
      category,
      author,
      summary,
      uploadedBy: String(req.body.uploadedBy || 'Usuario')
        .trim()
        .slice(0, 100),
      uploadedRole: req.body.role === 'docente' ? 'docente' : 'estudiante',
      fileName: path.basename(req.file.filename),
      originalFileName: path.basename(req.file.originalname).slice(0, 180),
      size: req.file.size,
      downloadUrl: `/uploads/${encodeURIComponent(req.file.filename)}`,
      createdAt: new Date().toISOString()
    };

    const books = await readBooks();
    books.push(book);
    await writeBooks(books);

    res.status(201).json({ book });

  } catch (error) {
    await fs.unlink(req.file.path).catch(() => {});
    next(error);
  }
});


// Seguimiento académico: datos de demostración persistidos en data/grades.json.
// El rol del frontend es demostrativo. Para uso institucional se necesita
// autenticación real y autorización del lado del servidor.

app.get('/api/grades', async (req, res, next) => {
  try {
    const role = String(req.query.role || '');
    const name = String(req.query.name || '').trim();

    if (!['docente', 'estudiante'].includes(role) || !name) {
      return res.status(400).json({
        error: 'Falta el perfil o el nombre del usuario.'
      });
    }

    const grades = await readGrades();

    const visible = role === 'docente'
      ? grades
      : grades.filter(
          g => g.studentName.toLocaleLowerCase('es') === name.toLocaleLowerCase('es')
        );

    res.json({
      grades: visible.sort(
        (a, b) => a.studentName.localeCompare(b.studentName, 'es')
      )
    });

  } catch (error) {
    next(error);
  }
});


app.post('/api/grades', async (req, res, next) => {
  try {
    if (req.body?.role !== 'docente') {
      return res.status(403).json({
        error: 'Solo el perfil docente puede registrar calificaciones en esta demostración.'
      });
    }

    const studentName = String(req.body.studentName || '').trim().slice(0, 120);
    const subject = String(req.body.subject || '').trim().slice(0, 100);
    const partial1 = Number(req.body.partial1);
    const partial2 = Number(req.body.partial2);

    if (!studentName || !subject) {
      return res.status(400).json({
        error: 'Escribe el nombre del alumno y la materia.'
      });
    }

    if (
      !Number.isFinite(partial1) ||
      !Number.isFinite(partial2) ||
      partial1 < 0 ||
      partial1 > 10 ||
      partial2 < 0 ||
      partial2 > 10
    ) {
      return res.status(400).json({
        error: 'Las calificaciones deben estar entre 0 y 10.'
      });
    }

    const grades = await readGrades();

    const key =
      `${studentName.toLocaleLowerCase('es')}|${subject.toLocaleLowerCase('es')}`;

    const existing = grades.find(
      g => `${g.studentName.toLocaleLowerCase('es')}|${g.subject.toLocaleLowerCase('es')}` === key
    );

    const record = {
      id: existing?.id || randomUUID(),
      studentName,
      subject,
      partial1: Math.round(partial1 * 10) / 10,
      partial2: Math.round(partial2 * 10) / 10,
      updatedAt: new Date().toISOString(),
      updatedBy: String(req.body.teacherName || 'Docente').slice(0, 120)
    };

    if (existing) {
      Object.assign(existing, record);
    } else {
      grades.push(record);
    }

    await writeGrades(grades);

    res.status(existing ? 200 : 201).json({
      grade: record
    });

  } catch (error) {
    next(error);
  }
});


// Busca videos reales y reproducibles mediante YouTube Data API v3.
// La API key se utiliza solo en el servidor.

app.get('/api/youtube/search', youtubeLimiter, async (req, res) => {
  try {
    const apiKey = process.env.YOUTUBE_API_KEY;

    if (!apiKey) {
      return res.status(503).json({
        error: 'Falta configurar YOUTUBE_API_KEY en el archivo .env del servidor.'
      });
    }

    const originalQuery =
      typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (!originalQuery) {
      return res.status(400).json({
        error: 'Escribe el tema que deseas buscar.'
      });
    }

    if (originalQuery.length > 2000) {
      return res.status(400).json({
        error: 'La instrucción es demasiado larga.'
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Falta configurar GEMINI_API_KEY para extraer el tema antes de buscar en YouTube.'
      });
    }

    // Gemini resume la instrucción antes de consultar YouTube.
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    const query = await extractYouTubeKeywords(originalQuery, ai);

    console.log(
      `Búsqueda de YouTube: "${originalQuery}" -> "${query}"`
    );

    const params = new URLSearchParams({
      part: 'snippet',
      q: query,
      type: 'video',
      maxResults: '5',
      order: 'relevance',
      relevanceLanguage: 'es',
      regionCode: 'MX',
      safeSearch: 'moderate',
      videoEmbeddable: 'true',
      key: apiKey
    });

    const ytResponse = await fetch(
      `https://www.googleapis.com/youtube/v3/search?${params}`
    );

    const ytData = await ytResponse.json().catch(() => ({}));

    if (!ytResponse.ok) {
      const apiMessage =
        ytData?.error?.message || 'YouTube no pudo completar la búsqueda.';

      console.error(
        'YouTube Data API error:',
        ytResponse.status,
        apiMessage
      );

      return res.status(502).json({
        error: 'No se pudieron obtener videos de YouTube. Verifica la API key, la API Data v3 y la cuota disponible.'
      });
    }

    const videos = (ytData.items || [])
      .filter(item =>
        item?.id?.kind === 'youtube#video' &&
        /^[a-zA-Z0-9_-]{11}$/.test(item.id.videoId || '')
      )
      .map(item => {
        const snippet = item.snippet || {};
        const thumbnails = snippet.thumbnails || {};

        const thumbnail =
          thumbnails.maxres?.url ||
          thumbnails.standard?.url ||
          thumbnails.high?.url ||
          thumbnails.medium?.url ||
          thumbnails.default?.url ||
          `https://i.ytimg.com/vi/${item.id.videoId}/hqdefault.jpg`;

        return {
          id: item.id.videoId,
          title: String(snippet.title || 'Video de YouTube').slice(0, 300),
          channel: String(snippet.channelTitle || 'Canal de YouTube').slice(0, 150),
          thumbnail,
          publishedAt: snippet.publishedAt || null
        };
      });

    res.set('Cache-Control', 'no-store');

    res.json({
      videos,
      searchQuery: query
    });

  } catch (error) {
    console.error('YouTube search error:', error);

    res.status(502).json({
      error: 'No fue posible consultar YouTube en este momento.'
    });
  }
});


app.post('/api/gemini', geminiLimiter, async (req, res) => {
  try {
    const prompt =
      typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';

    const systemInstruction =
      typeof req.body?.systemInstruction === 'string'
        ? req.body.systemInstruction.slice(0, 4000)
        : 'Eres un tutor académico. Responde en español claro.';

    if (!prompt) {
      return res.status(400).json({
        error: 'La pregunta está vacía.'
      });
    }

    if (prompt.length > 60_000) {
      return res.status(413).json({
        error: 'El contenido enviado es demasiado largo. Reduce el texto del archivo.'
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'Falta configurar GEMINI_API_KEY en el archivo .env del servidor.'
      });
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    const result = await ai.models.generateContent({
      model: MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.5,
        maxOutputTokens: 5000
      }
    });

    const text = result.text?.trim();

    if (!text) {
      return res.status(502).json({
        error: 'Gemini respondió sin contenido. Intenta de nuevo.'
      });
    }

    res.json({
      text,
      model: MODEL
    });

  } catch (error) {
    console.error('Gemini API error:', error);

    const status = Number(error?.status) || 502;

    res.status(
      status >= 400 && status < 600 ? status : 502
    ).json({
      error: 'No se pudo completar la consulta con Gemini. Verifica la API key, el modelo y la cuota de Google AI Studio.'
    });
  }
});


app.use((err, _req, res, _next) => {
  console.error(err);

  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'El PDF supera el límite de 40 MB.'
        : 'No se pudo procesar el archivo.';

    return res.status(400).json({ error: message });
  }

  if (err.message === 'Solo se permiten archivos PDF.') {
    return res.status(400).json({ error: err.message });
  }

  if (err.status === 404) {
    return res.status(404).json({
      error: 'Recurso no encontrado.'
    });
  }

  res.status(500).json({
    error: 'Ocurrió un error interno del servidor.'
  });
});


app.listen(PORT, () => {
  console.log(`Aula Inteligente disponible en http://localhost:${PORT}`);

  console.log(
    `Gemini: ${
      process.env.GEMINI_API_KEY
        ? `configurado (${MODEL})`
        : 'FALTA GEMINI_API_KEY en .env'
    }`
  );

  console.log(
    `YouTube Data API: ${
      process.env.YOUTUBE_API_KEY
        ? 'configurada'
        : 'FALTA YOUTUBE_API_KEY en .env'
    }`
  );
});
