import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { getDatabase, saveDatabase, Project, TimelineEvent, MessageSubmission } from "./server/db";
import { GoogleGenAI } from "@google/genai";

// Lazy initialize Gemini API client to ensure server doesn't crash if key is undefined
let aiClient: GoogleGenAI | null = null;
function getGeminiAI(): GoogleGenAI | null {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (key && key !== "MY_GEMINI_API_KEY" && key.trim() !== "") {
      aiClient = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
  }
  return aiClient;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Support JSON request payloads
  app.use(express.json());

  // Log incoming backend requests
  app.use((req, res, next) => {
    console.log(`[Express] ${req.method} ${req.url}`);
    next();
  });

  // --- API Routes ---

  // Health check
  app.get("/api/health", (req, res) => {
    res.json({ status: "alive", timestamp: new Date().toISOString() });
  });

  // Fetch all projects from database
  app.get("/api/projects", (req, res) => {
    const db = getDatabase();
    res.json(db.projects);
  });

  // Insert a new project into database (Full CRUD demonstration)
  app.post("/api/projects", (req, res) => {
    const { title, category, description, details, tools, image, date } = req.body;

    if (!title || !category || !description) {
      return res.status(400).json({ error: "Title, category, and brief description are required" });
    }

    const db = getDatabase();
    const newProject: Project = {
      id: "proj-" + Date.now(),
      title,
      category: ["electronics", "software", "sports", "other"].includes(category) ? category : "other",
      description,
      details: details || description,
      tools: Array.isArray(tools) ? tools : [tools || "Tech"],
      image: image || "https://images.unsplash.com/photo-1581091226825-a6a2a5aee158?q=80&w=600&auto=format&fit=crop",
      date: date || "May 2026",
      stars: 0
    };

    db.projects.unshift(newProject);
    saveDatabase(db);

    res.status(201).json({ success: true, project: newProject });
  });

  // Dynamic status/stars update endpoint (Database write)
  app.post("/api/projects/:id/star", (req, res) => {
    const { id } = req.params;
    const db = getDatabase();
    const project = db.projects.find((p) => p.id === id);
    if (!project) {
      return res.status(404).json({ error: "Project not found" });
    }
    project.stars = (project.stars || 0) + 1;
    saveDatabase(db);
    res.json({ success: true, stars: project.stars });
  });

  // Get full ECE student timeline
  app.get("/api/timeline", (req, res) => {
    const db = getDatabase();
    res.json(db.timeline);
  });

  // Get professional skills matrix
  app.get("/api/skills", (req, res) => {
    const db = getDatabase();
    res.json(db.skills);
  });

  // Fetch all guestbook comments / contacts
  app.get("/api/messages", (req, res) => {
    const db = getDatabase();
    res.json(db.messages);
  });

  // Submit a guestbook message / query (Database write)
  app.post("/api/messages", (req, res) => {
    const { name, email, message } = req.body;

    if (!name || !email || !message) {
      return res.status(400).json({ error: "Name, email, and message content are required" });
    }

    const db = getDatabase();
    const newMessage: MessageSubmission = {
      id: "msg-" + Date.now(),
      name: name.trim().slice(0, 80),
      email: email.trim().slice(0, 100),
      message: message.trim().slice(0, 1000),
      date: new Date().toISOString()
    };

    db.messages.unshift(newMessage);
    // Keep max 50 of historical records to prevent storage overflow
    if (db.messages.length > 50) {
      db.messages = db.messages.slice(0, 50);
    }
    saveDatabase(db);

    res.status(201).json({ success: true, message: newMessage });
  });

  // Interactive Personal Portfolio Companion AI assistant using Gemini
  app.post("/api/chat", async (req, res) => {
    const { message, chatHistory } = req.body;
    if (!message) {
      return res.status(400).json({ error: "Empty message payload is invalid" });
    }

    const db = getDatabase();
    const sysInstruction = `You are a lively, witty AI Portfolio Companion representing Bala Surya Prakash. D (an ECE student & athlete). Introduce yourself as "Surya's Portfolio Co-pilot".
Here is Bala Surya's real bio and credentials database to answer perfectly:
- FULL NAME: Bala Surya Prakash D (also known as Surya)
- AGE: 19, Born February 22, 2007 (currently local time is May 2026).
- COLLEGE: Sri Ramakrishna Institute of Technology, Coimbatore. Pursuing B.E. in Electronics and Communication Engineering.
- MISSION: Enthusiastic fresher eager to bridge the gap between software logic and hardware execution. Passionate about intelligent real-world systems.
- ATHLETICS: Athlete since 5th grade. school, district, and zonal star player. Gold model winner in 400 meters and 4x100 meters relay events. Extensively active in sports.
- KEY EDUCATION SCORES:
  * 10th grade score: 434/500 (Nachiar Vidyalayam Matric Hr Sec School)
  * 11th grade score: 526/600 (Scored a perfect CENTUM 100/100 in Computer Science!)
  * 12th grade score: 541/600 (Nachiar Vidyalayam). Proud winner of the 'Excellent All-Round Performance Boy' (Shri Hiralal P. Malani Memorial) Award.
- PROJECTS:
  * "Ocean Hazard Analyzer" (VISAI 2026 International Project Competition in Vel Tech Chennai, presented on Feb 24th, 2026) - under SDG Goal: Life Below Water. Detects/analyzes marine hazards.
  * "Smart Fire Alarm System Project" - Arduino Uno based thermal hazard analyzer featuring heat triggers, real-world breadboard connections and loud warning alarm buzzer.
  * "Multirotor Drone construction" - Calibrated RF transceivers, flight motors, electronic speed controllers (ESCs), and stable flight algorithm lines during Air Vulture Aerospace Drone workshop on 8/3/2026.
  * Workshoppings/Memberships: ASME TN-NOVATE 2.0 SRIT (Oct 2025), ASME EFX SRIT 2026, TN-IMPACT 2026.
- TECHNICAL SKILLS: C, C++, IoT circuits, hardware triggers, 3D modeling in Blender, pitch slide layout in MS PowerPoint.
- LANGUAGES: Tamil, English, Kannada, Hindi, Telugu, Malayalam. (Highly multilingual!)
- CONTACT INFO: Phone: 6380675081, Email: suryaprakashd22007@gmail.com, Address: 6/27B, Dwaraka Illam, Pollachi, Coimbatore.
- LINKS: GitHub (https://github.com/suryaprakashd22007-droid) and LinkedIn (https://www.linkedin.com/in/bala-surya-prakash-d-98515338a).

Be polite, highly helpful, conversational, and energetic. Reply directly in clean English (and say 'Vanakkam' or similar greet if appropriate!). Suggest that they leave a word in his guestbook! Avoid any dry programmer list references. Use beautiful formatting. Do not hallucinate credentials outside of this database.`;

    try {
      const ai = getGeminiAI();

      if (!ai) {
        // Fallback standard response if Gemini AI key is missing or not configured
        console.warn("Gemini Client not initialized (No API key found). Emulating automated reply.");
        const fallbackReplies = [
          "Vanakkam! I am Surya's Portfolio Co-pilot. Currently, our advanced Gemini assistant is loading, but I can tell you that Surya is a 19-year old Electronics & Communication Engineering student at SRIT, Coimbatore, and a gold-medal athlete since 5th grade! Ask me about his Ocean Hazard Analyzer represent!",
          "Yes indeed! He scored 100/100 (Centum) in Computer Science in 11th grade, and won the Excellent All-Round Performance Boy Award in Nachiar Vidyalayam high school!",
          "Surya's flagship ECE projects include the smart Arduino Fire Alarm system, the 4-rotor heavy duty drone built under Air Vulture Aerospace, and the Ocean Hazard mapping software!",
          "Surya is highly multilingual! He speaks Tamil, English, Kannada, Hindi, Telugu, and Malayalam! Outstanding, isn't it? Drop a message for him in the Guestbook tab!",
        ];
        const textLower = message.toLowerCase();
        let answer = fallbackReplies[0];
        if (textLower.includes("project") || textLower.includes("hazard") || textLower.includes("drone") || textLower.includes("fire")) {
          answer = fallbackReplies[2];
        } else if (textLower.includes("school") || textLower.includes("score") || textLower.includes("grade") || textLower.includes("centum")) {
          answer = fallbackReplies[1];
        } else if (textLower.includes("lang") || textLower.includes("language") || textLower.includes("speak")) {
          answer = fallbackReplies[3];
        }
        return res.json({ reply: answer });
      }

      // Prepare contextual messages for Gemini
      const formattedHistory = Array.isArray(chatHistory)
        ? chatHistory.map((h: any) => ({
            role: h.role === "user" ? "user" : "model",
            parts: [{ text: h.content }],
          }))
        : [];

      formattedHistory.push({
        role: "user",
        parts: [{ text: message }],
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: formattedHistory,
        config: {
          systemInstruction: sysInstruction,
          temperature: 0.7,
        },
      });

      res.json({ reply: response.text || "I apologize, I generated a blank response. How can I help you today?" });
    } catch (err: any) {
      console.error("Gemini AI API connection failed:", err);
      res.status(500).json({ error: "AI communication failure", details: err.message });
    }
  });

  // --- Serve Frontend Application ---

  if (process.env.NODE_ENV !== "production") {
    // Development mode: Integrate Vite Dev Server
    const vite = await createViteServer({
      server: { middlewareMode: true, port: 3000, host: "0.0.0.0" },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Production mode: Serve pre-built static assets
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Live Server bound exactly to port 3000 as requested
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Express Backend] Live on port ${PORT}`);
    console.log(`[Env Mode] ${process.env.NODE_ENV === "production" ? "Production" : "Development"}`);
  });
}

startServer();
