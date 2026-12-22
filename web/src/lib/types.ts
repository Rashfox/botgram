export interface BotStatus {
  state: 'idle' | 'scheduled' | 'running';
  schedulerRunning: boolean;
  isTaskRunning: boolean;
  activeTask: 'post' | 'interact' | null;
  activeTaskStartedAt: string | null;
  pendingJitterCount: number;
  startedAt: string;
  uptimeSeconds: number;
  withinActiveHours: boolean;
  schedule: {
    timezone: string;
    startHour: number;
    endHour: number;
    postCron: string;
    interactCron: string;
    postLabel: string;
    interactLabel: string;
  };
  limits: {
    maxPostsPerDay: number;
    maxLikesPerDay: number;
    maxCommentsPerDay: number;
    commentProbability: number;
  };
  stats: {
    today: {
      posts: number;
      likes: number;
      comments: number;
      commentReplies: number;
      commentOutbound: number;
    };
    totals: {
      post: { count: number; lastAt: string | null };
      like: { count: number; lastAt: string | null };
      comment_reply: { count: number; lastAt: string | null };
      comment_outbound: { count: number; lastAt: string | null };
    };
  };
  session: {
    exists: boolean;
    updatedAt: string | null;
    sizeBytes: number;
  };
  browser: {
    executablePath: string | null;
    exists: boolean;
    browsersPathEnv: string | null;
    hint: string | null;
  };
  profile?: {
    username: string;
    url: string;
  };
  lastRun: {
    task: 'post' | 'interact';
    trigger: 'manual' | 'scheduled';
    success: boolean;
    finishedAt: string;
  } | null;
  lastError: {
    task: 'post' | 'interact';
    message: string;
    occurredAt: string;
  } | null;
}

export interface LiveLogEntry {
  id: number;
  level: 'info' | 'warn' | 'error';
  timestamp: string;
  isoTime: string;
  message: string;
}

export interface ActionLogItem {
  id: number;
  action_type: string;
  target_id: string | null;
  details: string | null;
  created_at: string;
}

export interface RepliedCommentItem {
  comment_id: string;
  post_id: string | null;
  author: string | null;
  comment_text: string | null;
  reply_text: string | null;
  created_at: string;
}

export interface InteractedPostItem {
  post_id: string;
  hashtag: string | null;
  liked: number;
  commented: number;
  created_at: string;
}

export interface HistoryResponse {
  actions: ActionLogItem[];
  repliedComments: RepliedCommentItem[];
  interactedPosts: InteractedPostItem[];
}

export interface ScreenshotItem {
  name: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface ConnectionConfig {
  baseUrl: string;
  token: string;
}
