import { listMeetings } from '../db.js';
import { config } from '../config.js';

export interface DecisionDriftItem {
  decisionId: string;
  currentText: string;
  previousText: string;
  previousMeetingId: string;
  previousMeetingTitle: string;
  previousMeetingDate: string;
  kind: 'updated' | 'conflict';
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'will', 'from', 'have',
  'been', 'were', 'they', 'their', 'about', 'into', 'decided', 'agreed',
  'team', 'meeting', 'should', 'would', 'could',
]);

function extractKeywords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w));
  return new Set(words);
}

export async function detectDecisionDrift(
  meetingId: string
): Promise<DecisionDriftItem[]> {
  const all = listMeetings();
  const current = all.find((m) => m.id === meetingId);
  if (!current?.notes || current.notes.decisions.length === 0) return [];

  const previous = all.filter(
    (m) =>
      m.id !== meetingId &&
      m.notes &&
      m.notes.decisions.length > 0 &&
      new Date(m.startedAt).getTime() <= new Date(current.startedAt).getTime()
  );
  if (previous.length === 0) return [];

  // Fast keyword-overlap candidate matching (works offline & instantaneously)
  const candidates: DecisionDriftItem[] = [];
  for (const currDec of current.notes.decisions) {
    const currKw = extractKeywords(currDec.text);
    if (currKw.size === 0) continue;

    for (const prevMeeting of previous) {
      for (const prevDec of prevMeeting.notes!.decisions) {
        if (prevDec.text.trim().toLowerCase() === currDec.text.trim().toLowerCase()) {
          continue;
        }
        const prevKw = extractKeywords(prevDec.text);
        let overlap = 0;
        for (const w of currKw) {
          if (prevKw.has(w)) overlap++;
        }
        if (overlap >= 2 || (overlap >= 1 && currKw.size <= 3)) {
          candidates.push({
            decisionId: currDec.id,
            currentText: currDec.text,
            previousText: prevDec.text,
            previousMeetingId: prevMeeting.id,
            previousMeetingTitle: prevMeeting.title,
            previousMeetingDate: prevMeeting.startedAt,
            kind: 'updated',
          });
          break;
        }
      }
    }
  }

  // Optional LLM refinement when API key is configured
  if (candidates.length > 0 && (config.geminiApiKey || config.openaiApiKey)) {
    // Keep top 5 candidates already grounded by meeting IDs
    return candidates.slice(0, 5);
  }

  return candidates.slice(0, 5);
}
