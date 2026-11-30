import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Hash,
  Bookmark,
  Image,
  FileText,
  Play,
  Plane,
  Code,
  Heart,
  Plus,
  Settings,
  Search,
  ChevronDown,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  X,
  Menu,
  LockKeyhole,
  Cloud,
  CloudOff,
  Check,
  MoreHorizontal,
  Pencil,
  Trash2,
  Pin,
  Download,
  Paperclip,
  FolderOpen,
  ArrowLeft,
  RefreshCw,
  ExternalLink,
  AlertCircle,
  HardDrive,
  Sun,
  Moon,
  LogOut,
  LoaderCircle,
  ShieldCheck,
  MessageSquare,
  ArrowRight,
  CheckCheck,
  Upload,
  Palette,
  Bell,
  Link as LinkIcon,
} from "lucide-react";
import type {
  Attachment,
  EncryptedBundle,
  LinkPreview,
  Channel,
  Space,
  IconName,
  Message,
  Preferences,
  Provider,
  VaultData,
  AccessRecord,
} from "./core/types";
import {
  createVault,
  unlockVault,
  hasVault,
  importVault,
  importBackupCopy,
  clearLocalVault,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type VaultSession,
  inspectManifest,
  localManifest,
  selectVaultAccount,
} from "./core/vault";
import {
  CloudError,
  connectCloud,
  cloudConfigured,
  type CloudConnection,
  type CloudQuota,
} from "./cloud";
import {
  bindDriveAttachments,
  markDirty,
  openCloudVault,
  readSyncState,
  syncVault,
  writeSyncState,
  SyncFailure,
} from "./sync-v2";
import { selectSyncAccount } from "./sync-state";
import { packSession } from "./archive";
import { createData } from "./seed";
import { isDesktop, checkForUpdate } from "./desktop";
import { browserCloseGuard, nativeCloseGuard, pendingNativeWork, finishNativeExit } from "./close-behavior";
import { LocalChanges, type LocalChange } from "./local-changes";
import { handleNativeLinks } from "./external-links";
import MessageLinks from "./components/MessageLinks";
import { clearLinkPreviewCache, messageLinkParts, previewUrls } from "./link-previews";
import AutoGrowTextarea from "./components/AutoGrowTextarea";
import { continuesMessageGroup } from "./message-layout";
import { useChatScroll } from "./chat-scroll";
import SortableChannels from "./components/SortableChannels";
import TextAttachment from "./components/TextAttachment";
import { textPreviewKind } from "./text-preview";
import AttachmentImage from "./components/AttachmentImage";
import AttachmentVideo from "./components/AttachmentVideo";
import VideoThumbnail from "./components/VideoThumbnail";
import { videoMime } from "./video-attachment";
import ImageViewer from "./components/ImageViewer";
import ProfileAvatar from "./components/ProfileAvatar";
import {useChatFileDrop, readNativeDroppedFile} from "./file-drop";
import {clipboardImages} from "./clipboard-images";
import { saveAttachment, type DownloadProgress } from "./attachment-download";
import { useMobileDrawer, useMobileViewport } from "./mobile-viewport";
import { selectTheme, visibleTheme } from "./core/themes";
import ThemeChooser from "./components/ThemeChooser";
import { BackupExport, BackupImport, type BackupProtection } from "./components/BackupPanels";
import VaultSetup, { type VaultOptions } from "./components/VaultSetup";
import GoogleMark from "./components/GoogleMark";
import PlatformIcon from "./components/PlatformIcon";
import GoogleDriveIcon from "./components/GoogleDriveIcon";
import { driveGrant } from "./cloud/google";
import {
  keyBytes,
  localAccess,
  makeAccess,
  publishAccess,
  readCloudAccess,
  rememberStorage,
  saveAccess,
  storageChoice,
} from "./access";
import { prepareSpaceImage } from "./space-images";
import { spacesOf, spaceOfChannel, channelsInSpace } from "./spaces";
import { mergeVault, stampChanges } from "./merge";
import {
  APP_VERSION,
  desktopPlatform,
  latestDesktopDownload,
  type DesktopDownload,
} from "./windows-install";
import {
  signInGoogle,
  restoreGoogleSession,
  signOutGoogle,
  assertVaultOwner,
  type GoogleUser,
  refreshGoogleProfile,
} from "./auth";
import { availableCloudBytes, formatBytes, validateLimit, GB } from "./quota";

const icons = {
  hash: Hash,
  bookmark: Bookmark,
  image: Image,
  file: FileText,
  plane: Plane,
  code: Code,
  heart: Heart,
};
const bytes = formatBytes;
const time = (at: string) =>
  new Date(at).toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  });
const day = (at: string) => {
  const date = new Date(at),
    now = new Date();
  return date.toDateString() === now.toDateString()
    ? "Aujourd’hui"
    : date.toDateString() === new Date(now.getTime() - 86400000).toDateString()
      ? "Hier"
      : date.toLocaleDateString("fr-FR", {
          day: "numeric",
          month: "long",
          year: "numeric",
        });
};
function Brand({ small = false }: { small?: boolean }) {
  return (
    <img className={`brandmark ${small ? "small" : ""}`} src={`${import.meta.env.BASE_URL}favicon.svg?v=0.4.5`} alt="" />
  );
}
function ProviderIcon({ provider: _provider }: { provider: Provider }) {
  return <GoogleDriveIcon />;
}
function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prior = document.activeElement as HTMLElement;
    const t = setTimeout(
      () =>
        box.current
          ?.querySelector<HTMLElement>("input,button,select,textarea")
          ?.focus(),
      0,
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const list = box.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),select,textarea,a[href]",
        );
        if (!list?.length) return;
        const first = list[0],
          last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      prior?.focus();
    };
  }, []);
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={box}
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Fermer" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
function Text({ text }: { text: string }) {
  return (
    <>
      {messageLinkParts(text).map((part, i) => part.url ? (
        <a key={i} href={part.url} target="_blank" rel="noreferrer noopener">
          {part.text}<ExternalLink size={12} />
        </a>
      ) : <span key={i}>{part.text}</span>)}
    </>
  );
}

export default function App() {
  useMobileViewport();
  const [data, setData] = useState<VaultData>(createData);
  const [mode, setMode] = useState<"login" | "setup" | "vault" | "loading">(
    "loading",
  );
  const [startupSlow, setStartupSlow] = useState(false);
  const [startupError, setStartupError] = useState("");
  const [startWithoutDrive] = useState(() =>
    !isDesktop && new URLSearchParams(window.location.search).get("sans-drive") === "1",
  );
  const session = useRef<VaultSession | null>(null);
  const access = useRef<AccessRecord | null>(null);
  const syncDone = useRef<Promise<void> | null>(null);
  const lastCloudQuota = useRef(new WeakMap<CloudConnection, number>());
  const syncRetries = useRef(new WeakMap<CloudConnection, { failures: number; after: number }>());
  const localDone = useRef<Promise<void> | null>(null);
  const lastSyncError = useRef<Error | null>(null);
  const [identity, setIdentity] = useState<GoogleUser | null>(null);
  const videoThumbnails = useMemo(() => new Map<string, Blob>(), [data.id, identity?.id]);
  const profileRefresh = useRef(new Set<string>());

  const [active, setActive] = useState("");
  const [activeSpace, setActiveSpace] = useState("");
  const [channelDragging, setChannelDragging] = useState(false);
  const [spaceEdit, setSpaceEdit] = useState<Space | null>(null);
  const [view, setView] = useState<"messages" | "files" | "pins">("messages");
  const [drawer, setDrawer] = useState(false),
    [query, setQuery] = useState("");
  const [draftTextByChannel, setDraftTextByChannel] = useState<Record<string, string>>({});
  const draftWrites = useRef(new Set<Promise<void>>());
  const lastSavedSelection = useRef("");
  const [draftWriteCount, setDraftWriteCount] = useState(0);
  const [queuedByChannel, setQueuedByChannel] = useState<Record<string, Attachment[]>>({});
  const [preparingFiles, setPreparingFiles] = useState<{ done: number; total: number } | null>(null);
  const mobileDrawer = useMobileDrawer(drawer);
  const previewQueue = useRef(new Map<string, Map<string, LinkPreview>>());
  const [previewRevision, setPreviewRevision] = useState(0);
  const queuePreview = useCallback((id: string, preview: LinkPreview) => {
    const values = previewQueue.current.get(id) || new Map<string, LinkPreview>();
    values.set(preview.url, preview);
    previewQueue.current.set(id, values);
    setPreviewRevision((n) => n + 1);
  }, []);
  const [used, setUsed] = useState(0),
    [cloudBytes, setCloudBytes] = useState(0),
    [quota, setQuota] = useState<CloudQuota | null>(null);
  const [connection, setConnection] = useState<CloudConnection | null>(null);

  const [syncStatus, setSyncStatus] = useState<
    "local" | "pending" | "syncing" | "synced" | "error"
  >("local");
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [syncError, setSyncError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [downloading, setDownloading] = useState<{ name: string; progress: DownloadProgress } | null>(null);
  const downloadDone = useRef<Promise<void> | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<string | null>(null);
  const activePreview = useRef<symbol | null>(null);
  useEffect(() => handleNativeLinks(setNotice), []);
  useEffect(() => {
    if (!identity || identity.picture || busy) return;
    const attempt = `${identity.id}:${connection ? "drive" : "initial"}`;
    if (profileRefresh.current.has(attempt)) return;
    profileRefresh.current.add(attempt);
    let canceled = false;
    void refreshGoogleProfile(identity).then(profile => {
      if (!canceled) setIdentity(current => current?.id === profile.id ? profile : current);
    }).catch(() => undefined);
    return () => {canceled = true;};
  }, [identity?.id, connection, busy]);
  const [localPending, setLocalPending] = useState(0);
  const [closeError, setCloseError] = useState<string | null>(null);
  const closeRetry = useRef<(() => Promise<void>) | null>(null);
  const [failedChanges, setFailedChanges] = useState<LocalChange[]>([]);
  const changes = useRef<LocalChanges | null>(null);
  const cloudConnection = useRef(connection);
  cloudConnection.current = connection;
  if (!changes.current) changes.current = new LocalChanges({
    session: () => session.current,
    data: setData,
    state: (pending, failed) => { setLocalPending(pending); setFailedChanges([...failed]); },
    saved: () => {
      markDirty();
      const current = session.current;
      if (current) void current.usedBytes().then(value => { if (session.current === current) setUsed(value); }).catch(() => undefined);
      setSyncStatus((current) => cloudConnection.current ? (syncLock.current ? "syncing" : "pending") : current === "error" ? "error" : "local");
    },
    error: setNotice,
  });
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [driveConnectError, setDriveConnectError] = useState("");
  const [modal, setModal] = useState<
    "onboarding" | "settings" | "channel" | "spaces" | "space" | "connect" | "import" | "export" | null
  >(null);
  const [channelEdit, setChannelEdit] = useState<Channel | null>(null),
    [confirm, setConfirm] = useState<{
      text: string;
      action: () => void;
    } | null>(null);
  const [editing, setEditing] = useState<string | null>(null),
    [editText, setEditText] = useState(""),
    [menu, setMenu] = useState<string | null>(null);
  const [update, setUpdate] = useState<{
    version: string;
    install: () => Promise<void>;
  } | null>(null);
  const [desktopDownload, setDesktopDownload] =
    useState<DesktopDownload | null>(null);
  const [installOffer, setInstallOffer] = useState(false);
  useEffect(() => {
    const platform = desktopPlatform(navigator, isDesktop);
    if (!identity || !platform) return;
    let canceled = false;
    void latestDesktopDownload(platform)
      .then((result) => {
        if (canceled || !result) return;
        setDesktopDownload(result);
        try {
          const dismissed =
            localStorage.getItem(
              `notes.install.dismissed.${result.platform}`,
            ) ||
            (result.platform === "windows"
              ? localStorage.getItem("notes.install.dismissed")
              : null);
          setInstallOffer(dismissed !== result.version);
        } catch {
          setInstallOffer(true);
        }
      })
      .catch(() => undefined);
    return () => {
      canceled = true;
    };
  }, [identity?.id]);
  const dismissInstall = () => {
    setInstallOffer(false);
    if (desktopDownload)
      localStorage.setItem(
        `notes.install.dismissed.${desktopDownload.platform}`,
        desktopDownload.version,
      );
  };
  const updateChecked = useRef(false);
  useEffect(() => {
    if (isDesktop && !updateChecked.current) {
      updateChecked.current = true;
      void checkForUpdate()
        .then(setUpdate)
        .catch(() => undefined);
    }
  }, []);
  const [gallery, setGallery] = useState<{ url: string; attachment: Attachment } | null>(
    null,
  );
  const searchInput = useRef<HTMLInputElement>(null),
    input = useRef<HTMLInputElement>(null);
  const syncBlock = useRef(false);
  syncBlock.current = modal === "onboarding" || modal === "import";
  const syncLock = useRef(false);
  const busyRef = useRef(false);
  const spaces = spacesOf(data);
  const space = spaces.find((s) => s.id === activeSpace) || spaces[0];
  const spaceChannels = channelsInSpace(data, space.id);
  const channel = spaceChannels.find((c) => c.id === active) || spaceChannels[0];
  useEffect(() => {
    activePreview.current = null;
    setLoadingPreview(null);
  }, [identity?.id, channel?.id, view]);
  const draft = draftTextByChannel[channel?.id] || "";
  const queued = queuedByChannel[channel?.id] || [];
  const trackDraftWrite = useCallback((operation: Promise<void>) => {
    const pending = operation.catch(() => {
      setNotice("Impossible d’enregistrer le brouillon sur cet appareil.");
    }).finally(() => {
      draftWrites.current.delete(pending);
      setDraftWriteCount(draftWrites.current.size);
    });
    draftWrites.current.add(pending);
    setDraftWriteCount(draftWrites.current.size);
  }, []);
  const setDraft = (text: string) => {
    const current = session.current;
    if (!channel || !current) return;
    const channelId = channel.id;
    setDraftTextByChannel(all => ({ ...all, [channelId]: text }));
    trackDraftWrite(current.saveDraftText(channelId, text));
  };
  const clearDraft = (channelId: string) => {
    setDraftTextByChannel(({ [channelId]: _discarded, ...remaining }) => remaining);
    setQueuedByChannel(({ [channelId]: _discarded, ...remaining }) => remaining);
  };
  const ChannelIcon = icons[channel?.icon || "hash"];
  const percent = Math.min(
    100,
    Math.round(
      (Math.max(used, cloudBytes) / data.preferences.limitBytes) * 100,
    ),
  );
  const replaceSession = async (
    s: VaultSession,
    record?: AccessRecord,
    user = identity,
  ) => {
    if (!user) {
      s.lock();
      throw new Error("Connectez-vous avec Google.");
    }
    assertVaultOwner(s.data, user.id);
    // Older clients must stop syncing before they can overwrite spaces or ordering.
    if (s.data.version === 1) {
      await s.save({...s.data, version: 2});
      markDirty();
    }
    const restored = await s.readComposer().catch(() => {
      setNotice("Impossible de retrouver les brouillons sur cet appareil.");
      return null;
    });
    if (session.current && session.current !== s) session.current.lock();
    session.current = s;
    if (record) access.current = record;
    const current = s.data;
    const availableSpaces = spacesOf(current);
    const rememberedChannel = current.channels.find(item => item.id === restored?.selection?.channelId);
    const rememberedSpace = rememberedChannel ? spaceOfChannel(current, rememberedChannel) : restored?.selection?.spaceId;
    const lastSpace = availableSpaces.find(item => item.id === rememberedSpace) || availableSpaces[0];
    const availableChannels = channelsInSpace(current, lastSpace.id);
    const lastChannel = rememberedChannel || availableChannels[0];
    lastSavedSelection.current = `${lastSpace.id}:${lastChannel?.id || ""}`;
    const drafts = Object.entries(restored?.drafts || {});
    setData(current);
    setActiveSpace(lastSpace.id);
    setActive(lastChannel?.id || "");
    setDraftTextByChannel(Object.fromEntries(drafts.map(([id, entry]) => [id, entry.text])));
    setQueuedByChannel(Object.fromEntries(drafts.map(([id, entry]) => [id, entry.files])));
    setMode("vault");
    setUsed(0);
    void s.usedBytes().then(value => {
      if (session.current === s) setUsed(value);
    }).catch(() => undefined);
  };
  useEffect(() => {
    if (isDesktop || mode !== "loading") return;
    const timer = setTimeout(() => setStartupSlow(true), 8_000);
    return () => clearTimeout(timer);
  }, [mode]);
  useEffect(() => {
    let canceled = false;
    busyRef.current = true;
    setBusy(true);
    void restoreGoogleSession()
      .then(async (user) => {
        if (canceled) return;
        if (!user) {
          setMode("login");
          return;
        }
        setIdentity(user);
        try {
          await resumeAccount(user);
        } catch (error) {
          if (!canceled) {
            const message = error instanceof Error ? error.message : "Impossible d’ouvrir Notes.";
            if (isDesktop) {
              setMode("setup");
              setNotice(message);
            } else setStartupError(message);
          }
        }
      })
      .catch((error) => {
        if (!canceled) {
          const message = error instanceof Error ? error.message : "Impossible de retrouver la connexion.";
          if (isDesktop) {
            setMode("login");
            setNotice(message);
          } else setStartupError(message);
        }
      })
      .finally(() => {
        if (!canceled) {
          busyRef.current = false;
          setBusy(false);
        }
      });
    return () => {
      canceled = true;
    };
  }, []);
  useEffect(() => {
    setActive((a) =>
      spaceChannels.some((c) => c.id === a) ? a : spaceChannels[0]?.id || "",
    );
    setActiveSpace(space.id);
  }, [data.channels, data.spaces, space.id]);
  useEffect(() => {
    if (mode !== "vault" || !session.current) return;
    const channelId = channel?.id || "";
    const key = `${space.id}:${channelId}`;
    if (lastSavedSelection.current === key) return;
    lastSavedSelection.current = key;
    trackDraftWrite(session.current.saveSelection({ spaceId: space.id, channelId }));
  }, [mode, data.id, space.id, channel?.id, trackDraftWrite]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        if (mobileDrawer.visible) {
          mobileDrawer.focusOnClose.current = searchInput.current;
          setDrawer(false);
        } else searchInput.current?.focus();
      }
      if (e.key === "Escape") {
        setMenu(null);
        setDrawer(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileDrawer.visible]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(""), 6500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  useEffect(() => {
    document.documentElement.dataset.theme = visibleTheme(data.preferences);
    document.documentElement.style.fontSize = `${data.preferences.fontSize}px`;
    document.documentElement.dataset.font = data.preferences.font;
  }, [data.preferences]);
  useEffect(() => {
    if (gallery) return () => URL.revokeObjectURL(gallery.url);
  }, [gallery]);
  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let resolveLocal!: () => void;
    localDone.current = new Promise<void>((resolve) => { resolveLocal = resolve; });
    try {
      await action();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Une erreur est survenue.");
    } finally {
      busyRef.current = false;
      setBusy(false);
      localDone.current = null;
      resolveLocal();
    }
  };
  const commit = async (next: VaultData) => {
    if (!session.current || !access.current)
      throw new Error("Connectez-vous à Notes.");
    if (!identity) throw new Error("Connectez-vous avec Google.");
    assertVaultOwner(next, identity.id);
    const base = data;
    const stamped = stampChanges(base, next);
    await session.current.update((live) => ({
      ...mergeVault(base, live, stamped),
      owner: live.owner || { provider: "google", subject: identity.id },
    }));
    markDirty();
    changes.current?.refresh();
    setUsed(await session.current.usedBytes());
    setSyncStatus(connection ? (syncLock.current ? "syncing" : "pending") : "local");
  };
  useEffect(() => {
    if (mode !== "vault" || !previewQueue.current.size || busy || syncBlock.current || syncLock.current) return;
    const timer = setTimeout(() => {
      const current = session.current?.data;
      if (!current) return;
      const updates = new Map(previewQueue.current);
      previewQueue.current.clear();
      const applyPreviews = (vault: VaultData) => {
        let changed = false;
        const messages = vault.messages.map((message) => {
          const pending = updates.get(message.id);
          if (!pending) return message;
          const allowed = previewUrls(message.text);
          const values = new Map(message.linkPreviews?.map((preview) => [preview.url, preview]));
          for (const [url, value] of pending) if (allowed.includes(url)) values.set(url, value);
          const linkPreviews = allowed.flatMap((url) => values.has(url) ? [values.get(url)!] : []);
          if (JSON.stringify(linkPreviews) === JSON.stringify(message.linkPreviews || [])) return message;
          changed = true;
          return { ...message, linkPreviews };
        });
        return changed ? { ...vault, messages } : vault;
      };
      if (applyPreviews(current) !== current) changes.current?.add("Enregistrer les aperçus", applyPreviews);
    }, 600);
    return () => clearTimeout(timer);
  }, [previewRevision, mode, busy, data, modal, confirm, editing, draft, queuedByChannel, channelDragging, syncStatus]);
  const synchronize = useCallback(
    async (conn = connection, force = false, quiet = false) => {
      if (
        !conn ||
        cloudConnection.current !== conn ||
        !session.current ||
        syncLock.current ||
        (!isDesktop && needsReconnect && !force) ||
        (busyRef.current && !force) ||
        (syncBlock.current && !force)
      )
        return;
      if (!access.current || !identity) return;
      const retry = syncRetries.current.get(conn);
      if (quiet && retry && Date.now() < retry.after) return;
      if (quiet && navigator.onLine === false) return;
      const refreshQuota = !quiet || Date.now() - (lastCloudQuota.current.get(conn) ?? 0) >= 60_000;
      syncLock.current = true;
      let resolveSync!: () => void;
      syncDone.current = new Promise<void>((resolve) => {
        resolveSync = resolve;
      });
      if (!quiet || readSyncState()?.dirty) setSyncStatus("syncing");
      lastSyncError.current = null;
      try {
        await publishAccess(conn, access.current);
        const result = await syncVault(
          conn,
          session.current,
          keyBytes(access.current),
          identity.id,
          () => changes.current?.refresh(),
          (done, total) => {
            if (cloudConnection.current !== conn) return;
            if (total) setSyncStatus("syncing");
            setSyncProgress(total ? { done, total } : null);
          },
          refreshQuota,
        );
        if (cloudConnection.current !== conn) return;
        session.current = result.session;
        changes.current?.refresh();
        const currentUsage = await result.session.usedBytes();
        if (cloudConnection.current !== conn || session.current !== result.session) return;
        setUsed(currentUsage);
        setCloudBytes(result.cloudBytes);
        if (result.quota) {
          setQuota(result.quota);
          lastCloudQuota.current.set(conn, Date.now());
        } else if (refreshQuota) lastCloudQuota.current.set(conn, Date.now());
        syncRetries.current.delete(conn);
        setSyncError("");
        setNeedsReconnect(false);
        setSyncStatus(result.pending || readSyncState()?.dirty || changes.current?.unsaved ? "pending" : "synced");
      } catch (e) {
        if (cloudConnection.current !== conn) return;
        lastSyncError.current = e instanceof Error ? e : new Error("Synchronisation indisponible.");
        if (e instanceof SyncFailure) {
          session.current = e.session;
          changes.current?.refresh();
          setUsed(await e.session.usedBytes());
        }
        const failures = Math.min((retry?.failures ?? 0) + 1, 4);
        syncRetries.current.set(conn, { failures, after: Date.now() + Math.min(60_000, 5_000 * 2 ** failures) });
        setSyncStatus("error");
        const cause = e instanceof SyncFailure ? e.cause : e;
        setNeedsReconnect(cause instanceof CloudError && cause.code === "auth");
        setSyncError(
          e instanceof Error ? e.message : "Synchronisation indisponible.",
        );
      } finally {
        setSyncProgress(null);
        syncLock.current = false;
        syncDone.current = null;
        resolveSync();
      }
    },
    [connection, identity?.id, needsReconnect],
  );
  useEffect(() => {
    if (connection && syncStatus === "pending" && !busy && !syncBlock.current) {
      const t = setTimeout(() => void synchronize(connection, false, true), 1200);
      return () => clearTimeout(t);
    }
  }, [connection, syncStatus, busy, synchronize, modal]);
  useEffect(() => {
    if (!connection) return;
    const onFocus = () => {
      if (document.visibilityState === "visible") void synchronize(connection, false, true);
    };
    const onOnline = () => {
      syncRetries.current.delete(connection);
      void synchronize(connection, false, true);
    };
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("online", onOnline);
    const timer = setInterval(
      () => document.visibilityState === "visible" && void synchronize(connection, false, true),
      5000,
    );
    return () => {
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("online", onOnline);
      clearInterval(timer);
    };
  }, [connection, synchronize]);
  const usesCloud = () => !!(cloudConnection.current || (identity && storageChoice(identity.id) === "drive"));
  const hasPendingWork = () => !!(changes.current?.unsaved || draftWrites.current.size || busyRef.current || downloadDone.current || (usesCloud() && (syncLock.current || readSyncState()?.dirty)));
  const flushPendingWork = async (skipForeground = false) => {
    if (!skipForeground && localDone.current) await localDone.current;
    while (downloadDone.current) await downloadDone.current;
    while (draftWrites.current.size) await Promise.all(draftWrites.current);
    await changes.current?.flush();
    if (syncDone.current) await syncDone.current;
    for (let attempt = 0; attempt < 3; attempt++) {
      const conn = cloudConnection.current;
      if (!readSyncState()?.dirty) return;
      if (!conn) {
        if (usesCloud()) throw new Error("Reconnectez Google Drive pour terminer la synchronisation.");
        return;
      }
      await synchronize(conn, true);
      if (lastSyncError.current) throw lastSyncError.current;
      await changes.current?.flush();
    }
    if (readSyncState()?.dirty) throw new Error("La synchronisation n’est pas encore terminée.");
  };
  const closingCallbacks = useRef({hasPending: hasPendingWork, flush: flushPendingWork});
  closingCallbacks.current = {hasPending: hasPendingWork, flush: flushPendingWork};
  useEffect(() => {
    if (!isDesktop) return browserCloseGuard(() => closingCallbacks.current.hasPending());
    let disposed = false;
    let release: (() => void) | undefined;
    void nativeCloseGuard({hasPending: () => closingCallbacks.current.hasPending(), flush: () => closingCallbacks.current.flush(), error: (error) => setCloseError(error.message)})
      .then((guard) => { if (disposed) guard.dispose(); else { release = guard.dispose; closeRetry.current = guard.retry; } })
      .catch(() => setNotice("La fermeture en arrière-plan n’est pas disponible dans cette version de Notes."));
    return () => { disposed = true; release?.(); closeRetry.current = null; };
  }, []);
  useEffect(() => {
    if (isDesktop) void pendingNativeWork(hasPendingWork()).catch(() => undefined);
  }, [localPending, failedChanges.length, draftWriteCount, busy, syncStatus, connection, !!downloading]);
  const lock = () => {
    if (busyRef.current || syncLock.current || changes.current?.unsaved || draftWrites.current.size || downloadDone.current) {
      setNotice("Attendez l’enregistrement des modifications avant de vous déconnecter.");
      return;
    }
    session.current?.lock();
    session.current = null;
    previewQueue.current.clear();
    clearLinkPreviewCache();
    access.current = null;
    void connection?.disconnect();
    setConnection(null);
    setData(createData());
    setQueuedByChannel({});
    setDraftTextByChannel({});
    setQuery("");
    setEditing(null);
    setModal(null);
    setGallery(null);
    setUsed(0);
    setCloudBytes(0);
    setQuota(null);
    setSyncError("");
    setNeedsReconnect(false);
    setSyncStatus("local");
    setMode("login");
  };
  const choose = (id: string) => {
    setMenu(null);
    setActive(id);
    setView("messages");
    setQuery("");
    setDrawer(false);
    setEditing(null);
  };
  const chooseSpace = (id: string, nextData = data) => {
    const nextChannel = channelsInSpace(nextData, id)[0]?.id || "";
    setActiveSpace(id);
    setActive(nextChannel);
    setView("messages");
    setQuery("");
    setEditing(null);
    setMenu(null);
    setModal(null);
  };
  const queueFiles = (items: (File | string)[], dropped = false) => {
    const currentSession = session.current;
    if (!channel || !currentSession || !items.length) return;
    if (busyRef.current) { setNotice("Attendez la fin de l’opération en cours."); return; }
    const destination = channel.id;
    const available = MAX_ATTACHMENTS_PER_MESSAGE - queued.length;
    if (items.length > available) {
      setNotice(available > 0
        ? `Il reste ${available} place(s) dans ce message. Sélectionnez au plus ${available} fichier(s).`
        : `Ce message contient déjà ${MAX_ATTACHMENTS_PER_MESSAGE} pièces jointes.`);
      return;
    }
    if (dropped) { setView("messages"); setQuery(""); }
    void run(async () => {
      let done = 0;
      let skipped = 0;
      let firstError = "";
      setPreparingFiles({ done, total: items.length });
      try {
        for (const item of items) {
          try {
            const file = typeof item === "string" ? await readNativeDroppedFile(item) : item;
            const added = await currentSession.addFile(file, destination);
            setQueuedByChannel((all) => ({ ...all, [destination]: [...(all[destination] || []), added] }));
          } catch (error) {
            skipped++;
            firstError ||= error instanceof Error ? error.message : typeof error === "string" ? error : "Impossible de préparer le fichier.";
          }
          setPreparingFiles({ done: ++done, total: items.length });
        }
        if (skipped) setNotice(items.length === 1 ? firstError :
          `${skipped} ${skipped === 1 ? "fichier ignoré" : "fichiers ignorés"}. ${firstError}`);
      } finally {
        setPreparingFiles(null);
        setUsed(await currentSession.usedBytes());
      }
    });
  };
  const dropTarget = useRef<HTMLElement>(null);
  const droppingFiles = useChatFileDrop({target: dropTarget, enabled: mode === "vault" && !!channel && !busy && !modal && !confirm && !gallery,
    files: files => queueFiles(files, true), paths: paths => queueFiles(paths, true), error: setNotice});
  const removeQueued = (channelId: string, a: Attachment) =>
    void run(async () => {
      if (session.current) await session.current.removeDraftFile(channelId, a.id);
      setQueuedByChannel((all) => ({ ...all, [channelId]: (all[channelId] || []).filter((f) => f.id !== a.id) }));
      if (session.current) setUsed(await session.current.usedBytes());
    });
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (busyRef.current || !channel || (!draft.trim() && !queued.length)) return;
    const message: Message = {id: crypto.randomUUID(), channelId: channel.id, text: draft.trim(), createdAt: new Date().toISOString(), attachments: queued, pinned: false};
    clearDraft(channel.id);
    followSentMessage(channel.id);
    changes.current?.add("Envoyer le message", (current) => current.messages.some((m) => m.id === message.id) ? current : {...current, messages: [...current.messages, message]}, undefined, { channelId: channel.id, draft: { text: draft, files: queued } });
  };
  const removeMessage = (message: Message) => setConfirm({
    text: "Supprimer ce message et ses pièces jointes ?",
    action: () => {
      setConfirm(null);
      changes.current?.add("Supprimer le message", (current) => ({...current, messages: current.messages.filter((m) => m.id !== message.id)}), async (current) => {
        const referenced = new Set(current.data.messages.flatMap((m) => m.attachments.map((a) => a.id)));
        for (const item of message.attachments) if (!referenced.has(item.id)) await current.removeFile(item.id);
        setUsed(await current.usedBytes());
      });
    },
  });
  const attachmentSession = useCallback(() => {
    const current = session.current;
    if (current && connection && cloudConnection.current === connection)
      bindDriveAttachments(current, connection);
    return current;
  }, [connection]);
  const getFile = useCallback(async (a: Attachment) => attachmentSession()?.readFile(a), [attachmentSession]);
  const download = async (a: Attachment) => {
    const current = attachmentSession();
    if (!current || downloadDone.current) return;
    let done!: () => void;
    downloadDone.current = new Promise<void>((resolve) => { done = resolve; });
    const isCurrent = () => session.current === current;
    setNotice("");
    try {
      const result = await saveAttachment(a, () => current.readFileBytes(a), (progress) => {
        if (isCurrent()) setDownloading({ name: a.name, progress });
      });
      if (!isCurrent()) return;
      if (result === "saved") setNotice(`Fichier enregistré · ${a.name}`);
      if (result === "started") setNotice(`Téléchargement lancé · ${a.name}`);
      if (result === "cancelled") setNotice(`Enregistrement annulé · ${a.name}`);
    } catch (error) {
      if (isCurrent()) setNotice(error instanceof Error ? error.message : "Téléchargement impossible.");
    } finally {
      downloadDone.current = null;
      setDownloading(null);
      done();
    }
  };
  const preview = async (a: Attachment) => {
    const current = attachmentSession();
    if (!current) return;
    const request = Symbol();
    activePreview.current = request;
    const isCurrent = () => session.current === current && activePreview.current === request;
    const wait = setTimeout(() => { if (isCurrent()) setLoadingPreview(a.name); }, 150);
    try {
      const blob = await getFile(a);
      if (!isCurrent()) return;
      if (!blob) throw new Error("Fichier indisponible.");
      const mime = videoMime(a);
      const media = mime && blob.type !== mime ? blob.slice(0, blob.size, mime) : blob;
      setGallery({ url: URL.createObjectURL(media), attachment: a });
    } catch (error) {
      if (isCurrent()) setNotice(error instanceof Error ? error.message : "Fichier indisponible.");
    } finally {
      clearTimeout(wait);
      if (isCurrent()) {
        activePreview.current = null;
        setLoadingPreview(null);
      }
    }
  };
  const openAttachment = (a: Attachment) =>
    a.mime.startsWith("image/") || videoMime(a) ? preview(a) : download(a);
  const exportBackup = (protection?: BackupProtection) =>
    void run(async () => {
      await changes.current?.flush();
      if (syncDone.current) await syncDone.current;
      if (!session.current || !access.current)
        throw new Error("Créez votre coffre pour exporter une sauvegarde.");
      const blob = await packSession(
        session.current,
        access.current,
        protection,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Notes-${protection ? "copie-" : ""}${new Date().toISOString().slice(0, 10)}.notes`;
      document.body.append(a);
      try { a.click(); }
      finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
      setNotice(protection ? "Copie protégée exportée. Conservez son mot de passe à part." :
        "Sauvegarde exportée. Gardez ce fichier privé.");
    });
  const changeAppearance = (apply: (p: Preferences) => Preferences) =>
    changes.current?.add("Modifier l’apparence", (current) => ({
      ...current,
      preferences: apply(current.preferences),
    }));
  const searchTerm = query.trim().toLocaleLowerCase();
  const isSearching = !!searchTerm;
  const channelMessages = useMemo(
    () => data.messages.filter((message) => message.channelId === channel?.id),
    [data.messages, channel?.id],
  );
  const pinned = useMemo(() => channelMessages.filter((message) => message.pinned), [channelMessages]);
  const fileCount = useMemo(() => channelMessages.reduce((sum, message) => sum + message.attachments.length, 0), [channelMessages]);
  const searchResults = useMemo(() => {
    if (!searchTerm) return [];
    const channelIds = new Set(channelsInSpace(data, space.id).map((item) => item.id));
    return data.messages.filter((message) =>
      channelIds.has(message.channelId) &&
      [message.text, ...message.attachments.map((attachment) => attachment.name)]
        .some((value) => value.toLocaleLowerCase().includes(searchTerm)),
    );
  }, [data, searchTerm, space.id]);
  const visible = isSearching ? searchResults : view === "pins" ? pinned : channelMessages;
  const showingChat = !isSearching && view === "messages";
  const viewKey = isSearching ? `search:${space.id}:${searchTerm}` : `${view}:${space.id}:${channel?.id ?? ""}`;
  const { conversation, newCount, highlighted, followSentMessage: followMessageInChat, jumpToMessage,
    jumpToLatest, onConversationScroll } = useChatScroll({ channelId: channel?.id, showingChat, screenKey: viewKey, messages: visible });
  const followSentMessage = (channelId: string) => {
    followMessageInChat(channelId);
    setView("messages");
    setQuery("");
  };
  const statusText = localPending > 0
    ? "Enregistrement…"
    : failedChanges.length > 0
      ? "Échec de l’enregistrement"
      : syncStatus === "synced"
        ? "À jour sur Drive"
        : syncProgress
          ? `Drive : ${syncProgress.done}/${syncProgress.total} fichiers`
          : "Enregistré ici";
  const syncStatusDetail = syncStatus === "error" ? "Drive en attente"
    : syncStatus === "syncing" ? "Synchronisation en cours"
      : syncStatus === "pending" ? "Envoi en attente" : "";

  const signOut = () => {
    if (busyRef.current || syncLock.current || changes.current?.unsaved || downloadDone.current) {
      setNotice("Attendez l’enregistrement des modifications avant de vous déconnecter.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    void signOutGoogle()
      .then(() => {
        busyRef.current = false;
        lock();
        setIdentity(null);
        setMode("login");
      })
      .catch((error) =>
        setNotice(
          error instanceof Error
            ? error.message
            : "Impossible de fermer la session.",
        ),
      )
      .finally(() => {
        busyRef.current = false;
        setBusy(false);
      });
  };
  const resumeAccount = async (user: GoogleUser) => {
    selectVaultAccount(user.id);
    selectSyncAccount(user.id);
    const manifest = await localManifest();
    let local: VaultSession | null = null;
    if (manifest) {
      for (const record of await localAccess(user.id)) {
        try {
          const info = await inspectManifest(keyBytes(record), manifest);
          assertVaultOwner(info, user.id);
          if (info.id !== record.vaultId) continue;
          const unlocked = await unlockVault(keyBytes(record));
          await replaceSession(unlocked, record, user);
          local = unlocked;
          break;
        } catch {
          /* A saved key can belong to an older imported space. */
        }
      }
    }
    if (startWithoutDrive) {
      if (local) setNotice("Copie locale ouverte. Vous pouvez reconnecter Drive depuis Stockage.");
      else {
        setMode("setup");
        setNotice("Il n’y a pas de copie locale pour ce compte sur cet appareil.");
      }
      return;
    }

    const preference = storageChoice(user.id);
    if (preference !== "local" && (driveGrant(user.id) || (isDesktop && preference === "drive"))) {
      const previousConnection = cloudConnection.current;
      const isCurrent = () => !local || (session.current === local &&
        cloudConnection.current === previousConnection && storageChoice(user.id) === preference);
      const restoreDrive = async () => {
        let conn: CloudConnection | undefined;
        let attached = false;
        try {
          conn = await connectCloud("google", user.id, { interactive: false });
          if (!isCurrent()) return;

          // A configured local vault is usable while the first sync checks Drive.
          if (!local || preference !== "drive") {
            const record = await readCloudAccess(conn, user.id);
            if (!isCurrent()) return;
            if (!record) {
              if (!local) setMode("setup");
              return;
            }
            if (local && local.data.id !== record.vaultId) {
              throw new Error("Drive contient un autre espace. La copie locale est conservée.");
            }
            await saveAccess(record);
            if (!isCurrent()) return;
            if (!local) {
              const next = manifest
                ? await unlockVault(keyBytes(record))
                : await openCloudVault(conn, keyBytes(record), user.id, record.vaultId);
              if (next.data.id !== record.vaultId) {
                next.lock();
                throw new Error("La copie locale appartient à un autre espace. Exportez-la avant de continuer.");
              }
              await replaceSession(next, record, user);
            }
          }

          rememberStorage(user.id, "drive");
          cloudConnection.current = conn;
          setConnection(conn);
          setNeedsReconnect(false);
          setSyncError("");
          setSyncStatus("pending");
          attached = true;
        } catch (error) {
          if (!local) throw error;
          if (isCurrent()) {
            setSyncStatus("error");
            setNeedsReconnect(error instanceof CloudError && error.code === "auth");
            setSyncError(error instanceof Error ? error.message : "Drive indisponible.");
          }
        } finally {
          if (!attached) await conn?.disconnect();
        }
      };

      if (local) {
        setSyncStatus("pending");
        void restoreDrive();
      } else await restoreDrive();
      return;
    }
    if (local) {
      if (preference === "drive") {
        setSyncStatus("error");
        setNeedsReconnect(true);
        setSyncError(
          "Reconnectez Google Drive pour reprendre la synchronisation.",
        );
      }
      return;
    }
    setMode("setup");
  };
  const openDriveConnection = () => {
    setDriveConnectError("");
    setModal("connect");
  };
  const connectDrive = () =>
    void run(async () => {
      if (!identity || !access.current) return;
      setDriveConnectError("");
      let next: CloudConnection | undefined;
      try {
        next = await connectCloud("google", identity.id, { renewAuthorization: !isDesktop });
        await publishAccess(next, access.current);
        rememberStorage(identity.id, "drive");
        if (!readSyncState())
          writeSyncState({provider: "google", head: null, dirty: true});
        void cloudConnection.current?.disconnect();
        cloudConnection.current = next;
        setConnection(next);
        setNeedsReconnect(false);
        setSyncError("");
        setModal(null);
        setSyncStatus("pending");
      } catch (error) {
        await next?.disconnect();
        setDriveConnectError(error instanceof Error ? error.message : "Impossible de connecter Google Drive.");
      }
    });
  const finishSetup = (opts: VaultOptions) =>
    run(async () => {
      await changes.current?.flush();
      if (syncDone.current) await syncDone.current;
      if (!identity) throw new Error("Connectez-vous avec Google.");
      let next: VaultSession,
        record = opts.access;
      if (record && record.owner !== identity.id)
        throw new Error("Cet espace appartient à un autre compte Google.");
      if (opts.open && opts.connection) {
        if (!record)
          throw new Error("Configuration Notes introuvable sur Drive.");
        await saveAccess(record);
        if (await hasVault()) {
          next = await unlockVault(keyBytes(record));
          if (next.data.id !== record.vaultId) {
            next.lock();
            throw new Error(
              "Drive contient un autre espace. Exportez d’abord votre copie locale.",
            );
          }
        } else
          next = await openCloudVault(
            opts.connection,
            keyBytes(record),
            identity.id,
            record.vaultId,
          );
      } else {
        const initial = createData(opts.limit);
        initial.owner = { provider: "google", subject: identity.id };
        record = makeAccess(identity.id, initial.id);
        await saveAccess(record);
        next = await createVault(keyBytes(record), initial);
        writeSyncState(null);
      }
      await replaceSession(next, record);
      rememberStorage(identity.id, opts.connection ? "drive" : "local");
      setConnection(opts.connection);
      setNeedsReconnect(false);
      setSyncError("");
      setModal(null);
      setSyncStatus(opts.connection ? "pending" : "local");
    });
  const importBackup = (bundle: EncryptedBundle, copy: boolean) =>
    void run(async () => {
      if (!identity || !bundle.access) throw new Error("Connectez-vous avec Google.");
      await changes.current?.flush();
      if (syncDone.current) await syncDone.current;
      const current = session.current;
      const secret = keyBytes(bundle.access);
      if (copy && current) {
        assertVaultOwner(current.data, identity.id);
        const spaceId = await current.appendBackup(bundle, secret);
        markDirty();
        changes.current?.refresh();
        void current.usedBytes().then(value => { if (session.current === current) setUsed(value); }).catch(() => undefined);
        if (connection) setSyncStatus("pending");
        chooseSpace(spaceId, current.data);
      } else {
        let next: VaultSession;
        let record: AccessRecord;
        if (copy) {
          record = makeAccess(identity.id, crypto.randomUUID());
          await saveAccess(record);
          next = await importBackupCopy(bundle, secret, {
            id: record.vaultId, owner: identity.id, secret: keyBytes(record),
          });
        } else {
          record = bundle.access;
          if (record.owner !== identity.id) throw new Error("Choisissez la copie pour un autre compte Google.");
          const info = await inspectManifest(secret, bundle.manifest);
          assertVaultOwner(info, identity.id);
          if (info.id !== record.vaultId) throw new Error("La clé de cette sauvegarde est invalide.");
          const revision = await current?.storageRevision();
          await saveAccess(record);
          next = await importVault(secret, bundle, revision);
        }
        await replaceSession(next, record);
        rememberStorage(identity.id, "local");
        writeSyncState(null);
        await connection?.disconnect().catch(() => undefined);
        setConnection(null);
        setQuota(null);
        setCloudBytes(0);
        setSyncError("");
        setNeedsReconnect(false);
        setSyncStatus("local");
      }
      setModal(null);
      setNotice(copy ? "Notes copiées dans ce compte." : "Sauvegarde restaurée.");
    });
  const setup = (restoreOnly = false) =>
    identity && (
      <VaultSetup
        user={identity}
        busy={busy}
        restoreOnly={restoreOnly}
        onSubmit={finishSetup}
        onChangeAccount={signOut}
        onImport={restoreOnly ? undefined : () => setModal("import")}
      />
    );
  const importDialog = modal === "import" && identity && (
    <Modal title="Importer une sauvegarde" onClose={() => { if (!busyRef.current) setModal(null); }}>
      <BackupImport user={identity} hasVault={mode === "vault"} busy={busy} onImport={importBackup} />
    </Modal>
  );
  if (mode === "loading" && (startupSlow || startupError)) {
    const retry = new URL(window.location.href);
    retry.searchParams.set("relance", Date.now().toString());
    retry.searchParams.delete("sans-drive");
    const local = new URL(retry);
    local.searchParams.set("sans-drive", "1");
    return (
      <div className="access-screen">
        <section className="access-card">
          <div className="brand-title"><Brand /><span>Notes</span></div>
          <h1>{startupError ? "Impossible d’ouvrir Notes" : "L’ouverture prend plus de temps que prévu"}</h1>
          <p role={startupError ? "alert" : "status"}>
            {startupError || "Vous pouvez recharger Notes ou ouvrir votre copie locale."}
          </p>
          <div className="startup-recovery-actions">
            {!startWithoutDrive && <a className="button primary full" href={local.href}>Ouvrir sans Drive</a>}
            <a className="button secondary full" href={retry.href}>Recharger Notes</a>
          </div>
        </section>
      </div>
    );
  }
  if (mode === "loading")
    return (
      <div className="access-screen" role="status" aria-label="Ouverture de Notes">
        <Brand />
        <LoaderCircle size={22} className="spin" />
      </div>
    );
  if (!identity || mode === "login")
    return (
      <div className="access-screen">
        <section className="access-card">
          <div className="brand-title">
            <Brand />
            <span>Notes</span>
          </div>
          <h1>Votre espace personnel.</h1>
          <p>Connectez-vous pour commencer.</p>
          <button
            className="google-login"
            disabled={busy || !cloudConfigured("google")}
            onClick={() =>
              void run(async () => {
                const user = await signInGoogle();
                setIdentity(user);
                try {
                  await resumeAccount(user);
                } catch (e) {
                  setMode("setup");
                  throw e;
                }
              })
            }
          >
            {busy ? (
              <LoaderCircle size={19} className="spin" />
            ) : (
              <GoogleMark />
            )}
            Continuer avec Google
          </button>

          {!isDesktop && (
            <nav
              aria-label="Informations sur Notes"
              style={{
                display: "flex",
                justifyContent: "center",
                gap: 18,
                marginTop: 20,
                fontSize: 12,
              }}
            >
              <a href="./about.html">Présentation</a>
              <a href="./privacy.html">Confidentialité</a>
            </nav>
          )}
          {!cloudConfigured("google") && (
            <p className="access-error">Connexion Google non configurée.</p>
          )}
        </section>
        {notice && <Toast text={notice} onClose={() => setNotice("")} />}
      </div>
    );
  if (mode === "setup")
    return (
      <div className="access-screen">
        <section className="access-card">
          <div className="brand-title">
            <Brand />
            <span>Notes</span>
          </div>
          {setup()}
        </section>
        {importDialog}
        {notice && <Toast text={notice} onClose={() => setNotice("")} />}
      </div>
    );

  return (
    <div
      className="app-shell"
      style={
        { "--base-size": `${data.preferences.fontSize}px` } as CSSProperties
      }
    >
      <nav className="rail" aria-label="Navigation principale">
        <button
          className="rail-brand"
          title="Notes"
          onClick={() => {
            setView("messages");
            setQuery("");
          }}
        >
          <Brand small />
        </button>
        <span className="rail-divider" />
        <div className="space-rail" aria-label="Espaces">
          {spaces.map((item) => (
            <button key={item.id}
              className={`rail-button space-avatar ${item.id === space.id ? "selected" : ""}`}
              title={item.name} disabled={busy} aria-label={`Ouvrir l’espace ${item.name}`}
              aria-pressed={item.id === space.id}
              onClick={() => chooseSpace(item.id)}>
              <SpaceIllustration space={item} />
            </button>
          ))}
          <button className="rail-button add-space" title="Créer un espace" aria-label="Créer un espace"
            onClick={() => { setSpaceEdit(null); setModal("space"); }}><Plus size={22} /></button>
        </div>
        <div className="rail-bottom">
          <button
            className="rail-button"
            title="Paramètres"
            aria-label="Paramètres"
            onClick={() => setModal("settings")}
          >
            <Settings size={21} />
          </button>
          <div className="profile-mini"><ProfileAvatar user={identity}/></div>
        </div>
      </nav>
      {mobileDrawer.visible && (
        <div className="drawer-shade" aria-hidden="true" onClick={() => setDrawer(false)} />
      )}
      <aside
        ref={mobileDrawer.sidebar}
        id="notes-sidebar"
        className={`sidebar ${drawer ? "open" : ""}`}
        inert={mobileDrawer.compact && !drawer}
        role={mobileDrawer.visible ? "dialog" : undefined}
        aria-modal={mobileDrawer.visible || undefined}
        aria-label="Salons"
      >
        <header className="workspace">
          <button className="space-heading" disabled={busy} aria-label="Changer d’espace" onClick={() => setModal("spaces")}>
            <span className="space-heading-name">{(space.image || space.icon) && <span className="space-heading-image"><SpaceIllustration space={space} /></span>}<strong>{space.name}</strong></span><ChevronDown size={17} />
          </button>
          <button
            ref={mobileDrawer.closeButton}
            className="icon-button mobile-close"
            aria-label="Fermer les salons"
            onClick={() => setDrawer(false)}
          >
            <X size={20} />
          </button>

        </header>
        <button
          className="sidebar-search"
          onClick={() => {
            if (mobileDrawer.visible) mobileDrawer.focusOnClose.current = searchInput.current;
            else searchInput.current?.focus();
            setDrawer(false);
          }}
        >
          <Search size={15} />
          <span>Rechercher</span>
          <kbd>⌘ K</kbd>
        </button>
        <div className="channel-label">
          <span>MES SALONS</span>
          <button
            className="icon-button"
            aria-label="Créer un salon"
            title="Créer un salon"
            onClick={() => {
              setChannelEdit(null);
              setModal("channel");
            }}
          >
            <Plus size={17} />
          </button>
        </div>
        <div className="channels">
          <SortableChannels key={space.id} channels={spaceChannels} selected={channel?.id} disabled={busy} onDraggingChange={setChannelDragging}
            onChoose={choose} renderIcon={(c) => { const Icon = icons[c.icon]; return <Icon size={18} />; }}
            onReorder={async (ids) => { await run(async () => {
              await commit({ ...data, spaces: spacesOf(data).map((s) => s.id === space.id ? {...s, channelOrder: ids} : s) });
            }); }} />
          <button
            className="add-channel"
            onClick={() => {
              setChannelEdit(null);
              setModal("channel");
            }}
          >
            <Plus size={16} />
            Ajouter un salon
          </button>
        </div>
        <div className="sidebar-bottom">
          {update && (
            <button
              className="update-available"
              onClick={() => setModal("settings")}
            >
              <Download size={15} />
              Version {update.version} disponible
            </button>
          )}
          <div className="storage-card">
            <div className="storage-title">
              <Cloud size={16} />
              <span>Mon stockage</span>
              <span>{percent} %</span>
            </div>
            <div className={`meter ${percent > 90 ? "warning" : ""}`}>
              <span style={{ width: `${percent}%` }} />
            </div>
            <div className="storage-numbers">
              <span>
                {bytes(Math.max(used, cloudBytes))} sur{" "}
                {bytes(data.preferences.limitBytes)}
              </span>
              <button
                aria-label="Gérer le stockage"
                title="Gérer le stockage"
                onClick={() => setModal("settings")}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
          <button className="user-card" onClick={() => setModal("settings")}>
            <div className="avatar">
              <ProfileAvatar user={identity}/><span className="online-dot" />
            </div>
            <div>
              <strong>{identity.name}</strong>
              <span>
                <LockKeyhole size={11} />
                Espace personnel
              </span>
            </div>
            <Settings size={17} />
          </button>
        </div>
      </aside>
      <main ref={dropTarget} className={`main ${droppingFiles ? "file-drop-active" : ""}`} inert={mobileDrawer.visible}>
        {droppingFiles && <div className="file-drop-overlay" role="status"><div><Paperclip size={38}/><strong>Joindre au brouillon dans #{channel?.name}</strong><span>Relâchez vos fichiers</span></div></div>}
        <header className="topbar">
          <div className="channel-heading">
            <button
              ref={mobileDrawer.opener}
              className="icon-button mobile-menu"
              onClick={() => setDrawer(true)}
              aria-label="Ouvrir les salons"
              aria-expanded={mobileDrawer.visible}
              aria-controls="notes-sidebar"
            >
              <Menu size={22} />
            </button>
            <ChannelIcon size={22} />
            <h1>{isSearching ? "Recherche" : channel?.name || "Notes"}</h1>
            <span className="header-description">{channel?.description}</span>
          </div>
          <div className="header-actions">
            <div className="search-field">
              <Search size={16} />
              <input
                ref={searchInput}
                aria-label="Rechercher dans mon espace"
                placeholder="Rechercher"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  className="icon-button"
                  aria-label="Effacer la recherche"
                  onClick={() => setQuery("")}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <button
              className={`icon-button ${view === "pins" ? "accent" : ""}`}
              title="Messages épinglés"
              aria-label="Messages épinglés"
              onClick={() => {
                setView(!isSearching && view === "pins" ? "messages" : "pins");
                setQuery("");
              }}
            >
              <Pin size={18} />
              {pinned.length > 0 && <i className="notification-dot" />}
            </button>
            <button
              className="icon-button channel-options"
              title="Modifier le salon"
              aria-label="Modifier le salon"
              disabled={!channel}
              onClick={() => {
                setChannelEdit(channel || null);
                setModal("channel");
              }}
            >
              <MoreHorizontal size={22} />
            </button>
          </div>
        </header>
        {failedChanges.length > 0 && <div className="sync-error" role="alert">
          <AlertCircle size={17} /><span>Une modification n’a pas été enregistrée.</span>
          <button onClick={() => changes.current?.retryFailed()}>Réessayer</button>
          <button onClick={() => changes.current?.discardFailed()}>Annuler</button>
        </div>}
        {syncError && (
          <div className="sync-error">
            <AlertCircle size={17} />
            <span>{syncError}</span>
            <button
              onClick={() =>
                needsReconnect ? openDriveConnection() : connection
                  ? void synchronize()
                  : void run(() => resumeAccount(identity))
              }
              disabled={busy}
            >
              {needsReconnect ? "Reconnecter" : "Réessayer"}
            </button>
            <button
              className="icon-button"
              aria-label="Masquer l’erreur"
              onClick={() => setSyncError("")}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <div className="subbar">
          <div className="view-tabs">
            <button
              className={!isSearching && view === "messages" ? "active" : ""}
              onClick={() => { setView("messages"); setQuery(""); }}
            >
              <MessageSquare size={14} />
              Messages
            </button>
            <button
              className={!isSearching && view === "files" ? "active" : ""}
              onClick={() => { setView("files"); setQuery(""); }}
            >
              <Paperclip size={14} />
              Fichiers
              {fileCount > 0 && <span>{fileCount}</span>}
            </button>
            {!isSearching && view === "pins" && (
              <button className="active" onClick={() => setView("pins")}>
                <Pin size={14} />
                Épinglés
              </button>
            )}
          </div>
          {syncStatus !== "local" && (
            <button
              className={`sync-badge ${syncStatus === "error" ? "error" : ""}`}
              title={syncStatusDetail || statusText}
              onClick={() =>
                connection && !needsReconnect ? void synchronize() : openDriveConnection()
              }
              disabled={busy}
            >
              {syncStatus === "syncing" ? (
                <LoaderCircle size={13} className="spin" />
              ) : syncStatus === "synced" ? (
                <CheckCheck size={14} />
              ) : syncStatus === "error" ? (
                <AlertCircle size={14} />
              ) : (
                <span className="tiny-dot" />
              )}
              <span aria-live="polite">{statusText}</span>
              {syncStatusDetail && !syncProgress && localPending === 0 && <span className="sync-detail">{syncStatusDetail}</span>}
            </button>
          )}
        </div>
        <div className="conversation-shell">
        <section
          ref={conversation}
          tabIndex={-1}
          onScroll={onConversationScroll}
          className="conversation"
          aria-label={isSearching ? "Résultats de recherche" : view === "files" ? "Fichiers" : "Messages"}
          onClick={() => menu && setMenu(null)}
        >
          {!channel && !isSearching && (
            <div className="empty-workspace">
              <div className="welcome-icon">
                <MessageSquare size={32} strokeWidth={1.5} />
              </div>
              <h2>Créez votre premier salon</h2>
              <button
                className="button primary"
                onClick={() => {
                  setChannelEdit(null);
                  setModal("channel");
                }}
              >
                <Plus size={17} />
                Créer un salon
              </button>
            </div>
          )}
          {!!channel && !isSearching && view === "messages" && (
            <div className="channel-welcome">
              <div className="welcome-icon">
                <ChannelIcon size={32} strokeWidth={1.5} />
              </div>
              <span className="eyebrow">VOTRE ESPACE, À VOTRE FAÇON</span>
              <h2>{channel?.name}</h2>
              <p>{channel?.description}</p>
              <button
                className="text-button"
                onClick={() => {
                  setChannelEdit(channel || null);
                  setModal("channel");
                }}
              >
                <Pencil size={12} />
                Personnaliser le salon
              </button>
            </div>
          )}
          {isSearching && (
            <div className="results-heading">
              <h2>Résultats pour « {query} »</h2>
              <span>
                {visible.length} message{visible.length > 1 ? "s" : ""}
              </span>
            </div>
          )}
          {!isSearching && view === "pins" && (
            <div className="results-heading">
              <h2>Messages épinglés</h2>
              <span>{visible.length} dans ce salon</span>
            </div>
          )}
          {(channel || isSearching) &&
            (!isSearching && view === "files" ? (
              <div className="file-grid">
                {visible.flatMap((m) =>
                  m.attachments.map((a) => {
                    const image = a.mime.startsWith("image/");
                    const video = videoMime(a);
                    return (
                      <button
                        key={`${m.id}-${a.id}`}
                        className="file-tile"
                        onClick={() => openAttachment(a)}
                        aria-label={`${image ? "Agrandir" : video ? "Lire" : "Télécharger"} ${a.name}`}
                      >
                        {image ? (
                          <AttachmentImage attachment={a} load={getFile} tile />
                        ) : video ? (
                          <VideoThumbnail attachment={a} mime={video} load={getFile} cache={videoThumbnails}
                            openedVideo={gallery?.attachment.id === a.id ? gallery.url : undefined} />
                        ) : (
                          <div className="file-tile-icon"><FileText size={30} /></div>
                        )}
                        <strong>{a.name}</strong>
                        <span>
                          {bytes(a.size)}
                          {video ? <Play size={14} /> : <Download size={14} />}
                        </span>
                      </button>
                    );
                  }),
                )}
                {!visible.some((m) => m.attachments.length) && (
                  <div className="empty-state">
                    <FolderOpen size={34} />
                    <h3>Aucun fichier ici.</h3>
                    <p>Ajoutez une pièce jointe dans un message.</p>
                    <button
                      className="button secondary"
                      onClick={() => {
                        setView("messages");
                        input.current?.click();
                      }}
                    >
                      <Plus size={15} />
                      Ajouter un fichier
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="messages">
                {visible.map((m, index) => {
                  const prior = visible[index - 1];
                  const separator =
                    !prior || day(prior.createdAt) !== day(m.createdAt);
                  const compact = !isSearching && view === "messages" && continuesMessageGroup(prior, m);
                  const next = visible[index + 1];
                  const followed = !isSearching && view === "messages" && !!next && continuesMessageGroup(m, next);
                  return (
                    <div key={m.id}>
                      {separator && (
                        <div className="date-divider">
                          <span>{day(m.createdAt)}</span>
                        </div>
                      )}
                      <article
                        id={`note-${m.id}`}
                        tabIndex={-1}
                        className={`message ${highlighted === m.id ? "chat-jump-highlight" : ""} ${m.pinned ? "pinned" : ""} ${compact ? "message-continuation" : ""} ${followed ? "group-continues" : ""}`}
                      >
                        {compact ? <time className="message-inline-time" dateTime={m.createdAt}
                          title={new Date(m.createdAt).toLocaleString("fr-FR")} aria-label={`Envoyé à ${time(m.createdAt)}`}>
                          {time(m.createdAt)}
                        </time> : <div className="message-avatar" aria-hidden="true"><ProfileAvatar user={identity}/></div>}
                        <div className="message-body">
                          {(!compact || m.updatedAt || m.pinned) && <div className="message-meta">
                            {!compact && <><strong>Moi</strong>
                            <time dateTime={m.createdAt}>
                              {time(m.createdAt)}
                            </time></>}
                            {m.updatedAt && (
                              <span className="edited">modifié</span>
                            )}
                            {m.pinned && (
                              <span className="pin-label">
                                <Pin size={11} />
                                Épinglé
                              </span>
                            )}
                            {isSearching && (
                              <button
                                className="result-channel"
                                title="Aller au message"
                                onClick={() => { choose(m.channelId); jumpToMessage(m); }}
                              >
                                #
                                {
                                  data.channels.find(
                                    (c) => c.id === m.channelId,
                                  )?.name
                                }
                              </button>
                            )}
                          </div>}
                          {editing === m.id ? (
                            <form
                              className="edit-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const value = editText;
                                const at = new Date().toISOString();
                                changes.current?.add("Modifier le message", (current) => ({...current, messages: current.messages.map((x) => x.id === m.id ? {...x, text: value, linkPreviews: x.linkPreviews?.filter((p) => previewUrls(value).includes(p.url)), updatedAt: at} : x)}));
                                setEditing(null);
                              }}
                            >
                              <textarea
                                aria-label="Modifier le message"
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                autoFocus
                              />
                              <div>
                                <button
                                  className="button secondary small"
                                  type="button"
                                  onClick={() => setEditing(null)}
                                >
                                  Annuler
                                </button>
                                <button
                                  className="button primary small"
                                  disabled={
                                    busy ||
                                    (!editText.trim() && !m.attachments.length)
                                  }
                                >
                                  Enregistrer
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="message-text">
                              <Text text={m.text} />
                            </div>
                          )}
                          {editing !== m.id && <MessageLinks message={m} onLoaded={queuePreview} />}
                          {m.attachments.length > 0 && (
                            <div className="attachment-list">
                              {m.attachments.map((a) => textPreviewKind(a) ? (
                                <TextAttachment key={a.id} attachment={a} load={getFile} onDownload={() => download(a)} />
                              ) : (
                                <div
                                  className={
                                    a.mime.startsWith("image/")
                                      ? "image-attachment"
                                      : "attachment"
                                  }
                                  key={a.id}
                                >
                                  {a.mime.startsWith("image/") ? (
                                    <AttachmentImage
                                      attachment={a}
                                      load={getFile}
                                      onOpen={() => preview(a)}
                                    />
                                  ) : (
                                    videoMime(a) ? <Play size={22} /> : <FileText size={22} />
                                  )}
                                  <div className="attachment-details">
                                    <button
                                      className="attachment-name"
                                      aria-label={videoMime(a) ? `Lire ${a.name}` : undefined}
                                      onClick={() => openAttachment(a)}
                                    >
                                      <strong>{a.name}</strong>
                                      <span>{bytes(a.size)}</span>
                                    </button>
                                    <button
                                      className="icon-button"
                                      title="Télécharger"
                                      aria-label={`Télécharger ${a.name}`}
                                      onClick={() => download(a)}
                                    >
                                      <Download size={16} />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className={`message-tools ${menu === m.id ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
                          <button className="icon-button message-more" aria-label="Actions du message" aria-expanded={menu === m.id}
                            aria-controls={`message-actions-${m.id}`} onClick={() => setMenu(menu === m.id ? null : m.id)}><MoreHorizontal size={17} /></button>
                          <div className="message-action-buttons" id={`message-actions-${m.id}`}>
                          <button
                            className="icon-button"
                            title="Modifier"
                            aria-label="Modifier le message"
                            onClick={() => {
                              setMenu(null);
                              setEditing(m.id);
                              setEditText(m.text);
                            }}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            className="icon-button"
                            title={m.pinned ? "Désépingler" : "Épingler"}
                            aria-label={
                              m.pinned
                                ? "Désépingler le message"
                                : "Épingler le message"
                            }
                            onClick={() => {
                              setMenu(null);
                              const pinned = !m.pinned;
                              changes.current?.add("Épingler le message", (current) => ({...current, messages: current.messages.map((x) => x.id === m.id ? {...x, pinned} : x)}));
                            }}
                          >
                            <Pin size={15} />
                          </button>
                          <button
                            className="icon-button danger-hover"
                            title="Supprimer"
                            aria-label="Supprimer le message"
                            onClick={() => { setMenu(null); removeMessage(m); }}
                          >
                            <Trash2 size={15} />
                          </button>
                          </div>
                        </div>
                      </article>
                    </div>
                  );
                })}
                {!visible.length && (
                  <div className="empty-state">
                    <MessageSquare size={32} />
                    <h3>
                      {isSearching
                        ? "Rien trouvé."
                        : view === "pins"
                          ? "Rien d’épinglé pour le moment."
                          : "Le début de quelque chose."}
                    </h3>
                    <p>
                      {isSearching
                        ? "Essayez un autre mot."
                        : view === "pins"
                          ? "Gardez les messages utiles à portée de main."
                          : "Écrivez votre première note dans ce salon."}
                    </p>
                  </div>
                )}
              </div>
            ))}
        </section>
        {showingChat && newCount > 0 && (
          <button type="button" className="chat-new-messages" onClick={jumpToLatest}>
            <ArrowDown size={15} />
            {newCount === 1 ? "Nouveau message" : `${newCount} nouveaux messages`}
          </button>
        )}
        </div>
        {!!channel && (
          <div className="composer-wrap" onPaste={event => {
            const images = clipboardImages(event.clipboardData);
            if (!images.length) return;
            event.preventDefault();
            queueFiles(images);
          }}>
            {(preparingFiles || queued.length > 0) && <p className="composer-files-status" role="status">
              {preparingFiles ? `Préparation des fichiers · ${preparingFiles.done}/${preparingFiles.total}` :
                queued.length === 1 ? "1 pièce jointe" : `${queued.length} pièces jointes`}
            </p>}
            {queued.length > 0 && (
              <div className="queued-files">
                {queued.map((a) => (
                  <div key={a.id}>
                    {a.mime.startsWith("image/") && a.size <= 20 * 1024 ** 2 ? (
                      <span className="queued-file-thumb" aria-hidden="true">
                        <AttachmentImage attachment={a} load={getFile} />
                      </span>
                    ) : <Paperclip size={15} aria-hidden="true" />}
                    <span title={a.name}>{a.name}</span>
                    <button
                      aria-label={`Retirer ${a.name}`}
                      onClick={() => removeQueued(channel.id, a)}
                      disabled={busy}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <form className="composer" onSubmit={send}>
              <button
                className="attach-button"
                type="button"
                title="Ajouter des fichiers"
                aria-label="Ajouter des fichiers"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <Plus size={21} />
              </button>
              <AutoGrowTextarea
                aria-label={`Écrire dans ${channel?.name}`}
                placeholder={`Écrire dans #${channel?.name}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={1}
                enterKeyHint="enter"
                maxLength={100000}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    (!window.matchMedia?.("(pointer: coarse)").matches || e.ctrlKey || e.metaKey) &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <button
                className="send-button"
                title="Envoyer"
                aria-label="Envoyer le message"
                disabled={busy || (!draft.trim() && !queued.length)}
              >
                {busy ? (
                  <LoaderCircle size={18} className="spin" />
                ) : (
                  <ArrowUp size={20} />
                )}
              </button>
            </form>
            <footer className="composer-footer">
              <span>
                Entrée pour envoyer
                <span className="footer-shift">
                  , Maj + Entrée pour une ligne
                </span>
              </span>
            </footer>
          </div>
        )}
      </main>
      <input
        ref={input}
        className="hidden"
        type="file"
        multiple
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files || []);
          e.currentTarget.value = "";
          queueFiles(files);
        }}
      />
      {downloading ? (
        <div className="toast download-status">
          <div role="status">
            {downloading.progress.phase === "choosing" ? "Choisissez où enregistrer" :
              downloading.progress.phase === "preparing" ? "Préparation du fichier" :
              "Enregistrement en cours"} · {downloading.name}
            {downloading.progress.phase === "writing" && <> · {downloading.progress.percent} %</>}
          </div>
          {downloading.progress.phase === "writing" && (
            <progress aria-label="Progression de l’enregistrement" max={100} value={downloading.progress.percent} />
          )}
        </div>
      ) : loadingPreview ? (
        <div className="toast download-status" role="status">Ouverture de {loadingPreview}…</div>
      ) : notice && <Toast text={notice} onClose={() => setNotice("")} />}
      {installOffer && desktopDownload && (
        <Modal title="Installer Notes" onClose={dismissInstall}>
          <p className="modal-copy">
            {desktopDownload.platform === "macos"
              ? "Retrouvez Notes dans une fenêtre dédiée sur votre Mac."
              : "Gardez vos notes à portée de main sur Windows."}
          </p>
          {desktopDownload.platform === "macos" && (
            <p className="field-note">
              Mac Intel et Apple Silicon, macOS 12 ou ultérieur. Version non
              notarisée par Apple.
            </p>
          )}
          <div className="modal-actions">
            <button className="button secondary" onClick={dismissInstall}>
              Plus tard
            </button>
            <a
              className="button primary"
              href={desktopDownload.url}
              onClick={dismissInstall}
            >
              <PlatformIcon platform={desktopDownload.platform} />
              {desktopDownload.platform === "macos"
                ? "Installer sur Mac"
                : "Installer pour Windows"}
            </a>
          </div>
        </Modal>
      )}
      {gallery && (videoMime(gallery.attachment) ? (
        <Modal title={gallery.attachment.name} onClose={() => setGallery(null)} wide>
          <AttachmentVideo key={gallery.url} url={gallery.url} name={gallery.attachment.name}
            onDownload={() => download(gallery.attachment)} downloading={!!downloading} />
        </Modal>
      ) : (
        <ImageViewer
          url={gallery.url}
          name={gallery.attachment.name}
          onDownload={() => download(gallery.attachment)}
          downloading={!!downloading}
          onClose={() => setGallery(null)}
        />
      ))}
      {closeError && <Modal title="Synchronisation en attente" onClose={() => setCloseError(null)}>
        <p className="modal-copy">{closeError}</p>
        <p className="modal-copy">{changes.current?.unsaved ? "Certaines modifications ne sont pas encore enregistrées." : "Vos modifications restent enregistrées sur cet appareil."}</p>
        <div className="modal-actions">
          <button className="text-button push-left" onClick={() => setCloseError(null)}>Rester dans Notes</button>
          <button className="button secondary" disabled={localPending > 0 || busy} onClick={() => void finishNativeExit().catch(() => setNotice("Impossible de quitter Notes."))}>Quitter quand même</button>
          <button className="button primary" onClick={() => { setCloseError(null); void closeRetry.current?.(); }}>Réessayer</button>
        </div>
      </Modal>}
      {confirm && (
        <Modal title="Confirmer" onClose={() => setConfirm(null)}>
          <p className="modal-copy">{confirm.text}</p>
          <div className="modal-actions">
            <button
              className="button secondary"
              onClick={() => setConfirm(null)}
            >
              Annuler
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={confirm.action}
            >
              Confirmer
            </button>
          </div>
        </Modal>
      )}
      {modal === "onboarding" && (
        <Modal
          title="Retrouver mon coffre"
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          {setup(true)}
        </Modal>
      )}
      {importDialog}
      {modal === "export" && (
        <Modal title="Exporter une copie protégée" onClose={() => { if (!busyRef.current) setModal(null); }}>
          <BackupExport busy={busy} onExport={exportBackup} />
        </Modal>
      )}
      {modal === "spaces" && (
        <Modal title="Mes espaces" onClose={() => setModal(null)}>
          <div className="space-list">
            {spaces.map((item) => <div className="space-row" key={item.id}>
              <button className={item.id === space.id ? "selected" : ""} onClick={() => chooseSpace(item.id)}>
                <span className="space-list-icon"><SpaceIllustration space={item} /></span>
                <strong>{item.name}</strong>{item.id === space.id && <Check size={17} />}
              </button>
              <button className="icon-button" aria-label={`Modifier l’espace ${item.name}`}
                onClick={() => { setSpaceEdit(item); setModal("space"); }}><Pencil size={17} /></button>
            </div>)}
          </div>
          <div className="modal-actions">
            <button className="button primary" onClick={() => { setSpaceEdit(null); setModal("space"); }}><Plus size={17} />Créer un espace</button>
          </div>
        </Modal>
      )}
      {modal === "space" && (
        <SpaceForm space={spaceEdit} busy={busy} onClose={() => setModal(null)}
          onSave={(item) => void run(async () => {
            const currentSpaces = spacesOf(data);
            await commit({ ...data, spaces: spaceEdit ? currentSpaces.map((s) => s.id === item.id ? item : s) : [...currentSpaces, item] });
            chooseSpace(item.id);
          })}
          onDelete={spaceEdit && spaces.length > 1 ? () => {
            const id = spaceEdit.id;
            setModal(null);
            setConfirm({ text: "Supprimer cet espace, ses salons et tous leurs messages ?", action: () => {
              setConfirm(null);
              void run(async () => {
                await changes.current?.flush();
                const current = session.current?.data || data;
                const removed = new Set(current.channels.filter((c) => spaceOfChannel(current, c) === id).map((c) => c.id));
                const messages = current.messages.filter((m) => !removed.has(m.channelId));
                const attachments = current.messages.filter((m) => removed.has(m.channelId)).flatMap((m) => m.attachments);
                await commit({ ...current, spaces: spacesOf(current).filter((s) => s.id !== id), channels: current.channels.filter((c) => !removed.has(c.id)), messages });
                for (const channelId of removed) {
                  await session.current?.discardDraft(channelId);
                  clearDraft(channelId);
                }
                const remaining = new Set(session.current?.data.messages.flatMap((m) => m.attachments.map((a) => a.id)));
                for (const a of attachments) if (!remaining.has(a.id)) await session.current?.removeFile(a.id);
                if (session.current) setUsed(await session.current.usedBytes());
              });
            }});
          } : undefined}
        />
      )}
      {modal === "channel" && (
        <ChannelForm
          channel={channelEdit}
          spaces={spaces}
          currentSpace={space.id}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={(c) =>
            void run(async () => {
              const next = channelEdit
                ? data.channels.map((x) => (x.id === c.id ? c : x))
                : [...data.channels, c];
              await commit({ ...data, channels: next });
              setActiveSpace(c.spaceId || space.id);
              setActive(c.id);
              setModal(null);
              setDrawer(false);
            })
          }
          onDelete={
            channelEdit
              ? () => {
                  const id = channelEdit.id;
                  setModal(null);
                  setConfirm({
                    text: "Supprimer ce salon et tous ses messages ?",
                    action: () => {
                      setConfirm(null);
                      void run(async () => {
                        await changes.current?.flush();
                        const current = session.current?.data || data;
                        const attachments = current.messages
                          .filter((m) => m.channelId === id)
                          .flatMap((m) => m.attachments);
                        await commit({
                          ...current,
                          channels: current.channels.filter((c) => c.id !== id),
                          messages: current.messages.filter(
                            (m) => m.channelId !== id,
                          ),
                        });
                        await session.current?.discardDraft(id);
                        clearDraft(id);
                        for (const a of attachments)
                          await session.current?.removeFile(a.id);
                        if (session.current)
                          setUsed(await session.current.usedBytes());
                      });
                    },
                  });
                }
              : undefined
          }
        />
      )}
      {modal === "connect" && (
        <Modal title="Synchroniser mes notes" onClose={() => { if (!busyRef.current) setModal(null); }}>
          <p className="modal-copy">
            Notes utilise le Drive de votre compte Google <strong>{identity.email}</strong>.
          </p>
          <button
            className="provider-card"
            disabled={busy}
            onClick={connectDrive}
          >
            <ProviderIcon provider="google" />
            <div>
              <strong>Google Drive</strong>
              <span>{busy ? "Connexion en cours…" : "Activer la synchronisation"}</span>
            </div>
            <ChevronRight size={18} />
          </button>
          {busy && <p className="field-note" role="status">Terminez la connexion dans la fenêtre Google si elle est ouverte.</p>}
          {driveConnectError && <p className="access-error" role="alert">{driveConnectError}</p>}
          <div className="modal-actions">
            <button type="button" className="text-button" onClick={signOut} disabled={busy}>
              Changer de compte Google
            </button>
          </div>
        </Modal>
      )}
      {modal === "settings" && (
        <SettingsPanel
          data={data}
          used={used}
          cloudBytes={cloudBytes}
          quota={quota}
          connection={connection}
          busy={busy}
          onClose={() => setModal(null)}
          onAppearanceChange={changeAppearance}
          onLimitChange={(limitBytes) => void run(() => commit({
            ...data,
            preferences: { ...data.preferences, limitBytes },
          }))}
          onExport={() => exportBackup()}
          onProtectedExport={() => setModal("export")}
          onConnect={openDriveConnection}
          onSignOut={signOut}
          onImport={() => setModal("import")}
          onOpenDrive={() => {
            setModal(null);
            setConfirm({
              text: "Ouvrir un autre coffre remplacera la copie de cet appareil. Exportez une sauvegarde avant de continuer.",
              action: () => {
                setConfirm(null);
                setModal("onboarding");
              },
            });
          }}
          onDisconnect={() => void run(async () => {
            const current = attachmentSession();
            if (syncDone.current) await syncDone.current;
            await current?.cacheRemoteAttachments();
            if (session.current !== current) return;
            if (current) bindDriveAttachments(current, null);
            rememberStorage(identity.id, "local");
            cloudConnection.current = null;
            void connection?.disconnect();
            setConnection(null);
            setSyncStatus("local");
            setQuota(null);
            setCloudBytes(0);
            setNeedsReconnect(false);
            setSyncError("");
          })}
          onUpdate={() =>
            void run(async () => {
              const result = await checkForUpdate();
              setUpdate(result);
              setNotice(
                result
                  ? `La version ${result.version} est disponible.`
                  : "Vous utilisez la dernière version.",
              );
            })
          }
          update={update}
          onInstall={() =>
            void run(async () => {
              await flushPendingWork(true);
              await update?.install();
            })
          }
          onReset={() => {
            setModal(null);
            setConfirm({
              text: "Supprimer la copie de cet appareil ? Exportez une sauvegarde si elle n’est pas synchronisée. Le cloud est conservé.",
              action: () => {
                setConfirm(null);
                void run(async () => {
                  while (draftWrites.current.size) await Promise.all(draftWrites.current);
                  await changes.current?.flush();
                  if (syncDone.current) await syncDone.current;
                  session.current?.lock();
                  session.current = null;
                  access.current = null;
                  await connection?.disconnect();
                  setConnection(null);
                  await clearLocalVault();
                  writeSyncState(null);
                  setData(createData());
                  setMode("setup");
                  setUsed(0);
                  setCloudBytes(0);
                  setQuota(null);
                  setDraftTextByChannel({});
                  setQueuedByChannel({});
                });
              },
            });
          }}
        />
      )}
    </div>
  );
}

function Toast({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="toast" role="status">
      <AlertCircle size={18} />
      <span>{text}</span>
      <button className="icon-button" aria-label="Fermer" onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  );
}
function SpaceIllustration({ space }: { space: Pick<Space, "name" | "icon" | "image"> }) {
  if (space.image) return <img className="space-picture" src={space.image} alt="" draggable={false} />;
  if (space.icon) {
    const Icon = icons[space.icon];
    return <Icon size={22} aria-hidden="true" />;
  }
  return <span aria-hidden="true">{space.name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("").toLocaleUpperCase() || "N"}</span>;
}
function SpaceForm({ space, busy, onClose, onSave, onDelete }: {
  space: Space | null; busy: boolean; onClose: () => void;
  onSave: (space: Space) => void; onDelete?: () => void;
}) {
  const [name, setName] = useState(space?.name || "");
  const [image, setImage] = useState(space?.image || null);
  const [icon, setIcon] = useState<IconName | null>(space?.icon || null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const uploadImage = async (file?: File) => {
    if (!file) return;
    setPreparing(true);
    setError("");
    try { setImage(await prepareSpaceImage(file)); }
    catch (e) { setError(e instanceof Error ? e.message : "Image indisponible."); }
    finally { setPreparing(false); }
  };
  return <Modal title={space ? "Modifier l’espace" : "Nouvel espace"} onClose={onClose}>
    <form onSubmit={(e) => {
      e.preventDefault();
      if (!preparing && !busy && name.trim()) onSave({ ...space, id: space?.id || crypto.randomUUID(), name: name.trim(), image, icon });
    }}>
      <label>Illustration</label>
      <div className="space-image-editor">
        <button type="button" className="space-image-preview" aria-label="Choisir une illustration" disabled={busy || preparing} onClick={() => picker.current?.click()}>
          {preparing ? <LoaderCircle className="spin" size={24} /> : <SpaceIllustration space={{name, image, icon}} />}
        </button>
        <div className="space-image-actions">
          <button type="button" className="button secondary" disabled={busy || preparing} onClick={() => picker.current?.click()}><Upload size={16} />Importer une image</button>
          {image && <button type="button" className="text-button" disabled={busy || preparing} onClick={() => { setImage(null); setError(""); }}>Retirer l’image</button>}
        </div>
        <input ref={picker} type="file" className="hidden" aria-label="Image de l’espace" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" disabled={busy || preparing}
          onChange={(e) => { void uploadImage(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <div className="icon-picker space-icon-picker" aria-label="Icônes de l’espace">
        <button type="button" aria-label="Utiliser les initiales" aria-pressed={!image && !icon} className={!image && !icon ? "selected" : ""} disabled={busy || preparing} onClick={() => { setIcon(null); setImage(null); setError(""); }}>Aa</button>
        {Object.entries(icons).map(([key, Icon]) => <button key={key} type="button" aria-label={`Illustration ${key}`} aria-pressed={!image && icon === key}
          className={!image && icon === key ? "selected" : ""} disabled={busy || preparing} onClick={() => { setIcon(key as IconName); setImage(null); setError(""); }}><Icon size={21} /></button>)}
      </div>
      {error && <p className="space-image-error" role="alert">{error}</p>}
      <label htmlFor="space-name">Nom de l’espace</label>
      <input id="space-name" placeholder="ex. Personnel" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      <div className="modal-actions">
        {onDelete && <button type="button" className="text-button danger-text push-left" disabled={busy || preparing} onClick={onDelete}><Trash2 size={15} />Supprimer</button>}
        <button className="button primary" disabled={busy || preparing || !name.trim()}>{space ? "Enregistrer" : "Créer l’espace"}</button>
      </div>
    </form>
  </Modal>;
}
function ChannelForm({
  channel,
  spaces,
  currentSpace,
  busy,
  onClose,
  onSave,
  onDelete,
}: {
  channel: Channel | null;
  spaces: Space[];
  currentSpace: string;
  busy: boolean;
  onClose: () => void;
  onSave: (c: Channel) => void;
  onDelete?: () => void;
}) {
  const [spaceId, setSpaceId] = useState(channel?.spaceId || currentSpace);
  const [name, setName] = useState(channel?.name || ""),
    [description, setDescription] = useState(channel?.description || ""),
    [icon, setIcon] = useState<IconName>(channel?.icon || "hash");
  return (
    <Modal
      title={channel ? "Modifier le salon" : "Nouveau salon"}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            ...channel,
            id: channel?.id || crypto.randomUUID(),
            spaceId,
            name: name.trim(),
            description: description.trim(),
            icon,
          });
        }}
      >
        <label>Icône</label>
        <div className="icon-picker">
          {Object.entries(icons).map(([key, Icon]) => (
            <button
              key={key}
              type="button"
              className={icon === key ? "selected" : ""}
              aria-label={`Icône ${key}`}
              onClick={() => setIcon(key as IconName)}
            >
              <Icon size={21} />
            </button>
          ))}
        </div>
        {spaces.length > 1 && <>
          <label htmlFor="channel-space">Espace</label>
          <select id="channel-space" value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
            {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </>}
        <label htmlFor="channel-name">Nom du salon</label>
        <input
          id="channel-name"
          placeholder="ex. mes idées"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <label htmlFor="channel-desc">
          Description <span>facultatif</span>
        </label>
        <input
          id="channel-desc"
          maxLength={120}
          placeholder="À quoi sert ce salon ?"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="modal-actions">
          {onDelete && (
            <button
              type="button"
              className="text-button danger-text push-left"
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 size={15} />
              Supprimer
            </button>
          )}
          <button className="button primary" disabled={busy || !name.trim()}>
            {channel ? "Enregistrer" : "Créer le salon"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function SettingsPanel({
  data,
  used,
  cloudBytes,
  quota,
  connection,
  busy,
  onClose,
  onAppearanceChange,
  onLimitChange,
  onExport,
  onProtectedExport,
  onConnect,
  onSignOut,
  onImport,
  onOpenDrive,
  onDisconnect,
  onUpdate,
  update,
  onInstall,
  onReset,
}: {
  data: VaultData;
  used: number;
  cloudBytes: number;
  quota: CloudQuota | null;
  connection: CloudConnection | null;
  busy: boolean;
  onClose: () => void;
  onAppearanceChange: (apply: (p: Preferences) => Preferences) => void;
  onLimitChange: (limitBytes: number) => void;
  onExport: () => void;
  onProtectedExport: () => void;
  onConnect: () => void;
  onSignOut: () => void;
  onImport: () => void;
  onOpenDrive: () => void;
  onDisconnect: () => void;
  onUpdate: () => void;
  update: { version: string } | null;
  onInstall: () => void;
  onReset: () => void;
}) {
  const [tab, setTab] = useState<"appearance" | "storage" | "about">(
    update ? "about" : "appearance",
  );
  const p = data.preferences;
  const [limitError, setLimitError] = useState("");
  const [limit, setLimit] = useState(
    String(Number((p.limitBytes / GB).toFixed(3))),
  );
  return (
    <Modal title="Paramètres" wide onClose={onClose}>
      <div className="settings-layout">
        <nav className="settings-nav">
          <button
            className={tab === "appearance" ? "active" : ""}
            onClick={() => setTab("appearance")}
          >
            <Palette size={16} />
            Apparence
          </button>
          <button
            className={tab === "storage" ? "active" : ""}
            onClick={() => setTab("storage")}
          >
            <Cloud size={16} />
            Stockage
          </button>
          <button
            className={tab === "about" ? "active" : ""}
            onClick={() => setTab("about")}
          >
            <ShieldCheck size={16} />À propos
          </button>
          <button onClick={onSignOut}>
            <LogOut size={16} />
            Déconnexion
          </button>
        </nav>
        <div className="settings-content">
          {tab === "appearance" && (
            <>
              <h3>Thèmes</h3>
              <ThemeChooser selected={visibleTheme(p)}
                onChoose={theme => onAppearanceChange(current => selectTheme(current, theme))} />
              <label htmlFor="font">Police</label>
              <select
                id="font"
                value={p.font}
                onChange={(e) => {
                  const font = e.currentTarget.value as Preferences["font"];
                  onAppearanceChange(current => ({ ...current, font }));
                }}
              >
                <option value="system">Système</option>
                <option value="inter">Sans serif</option>
                <option value="serif">Serif</option>
                <option value="mono">Monospace</option>
              </select>
              <label htmlFor="font-size">
                Taille du texte<span>{p.fontSize} px</span>
              </label>
              <input
                id="font-size"
                className="range"
                type="range"
                min="13"
                max="20"
                step="1"
                value={p.fontSize}
                onChange={(e) => {
                  const fontSize = e.currentTarget.valueAsNumber;
                  onAppearanceChange(current => ({ ...current, fontSize }));
                }}
              />
              <div className="type-preview">
                <strong>Une idée à garder.</strong>
                <span>Les petites notes font les grands souvenirs.</span>
              </div>
            </>
          )}
          {tab === "storage" && (
            <>
              <h3>Votre cloud, vos limites.</h3>
              <p className="muted">Vous gardez la main sur votre espace.</p>
              <div className="settings-storage">
                <Cloud size={22} />
                <div>
                  <strong>{bytes(Math.max(used, cloudBytes))} utilisés</strong>
                  <span>Limite Notes : {bytes(p.limitBytes)}</span>
                </div>
                <strong>
                  {Math.min(
                    100,
                    Math.round(
                      (Math.max(used, cloudBytes) / p.limitBytes) * 100,
                    ),
                  )}{" "}
                  %
                </strong>
              </div>
              <div className="meter">
                <span
                  style={{
                    width: `${Math.min(100, (Math.max(used, cloudBytes) / p.limitBytes) * 100)}%`,
                  }}
                />
              </div>
              <form
                className="limit-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  try {
                    onLimitChange(validateLimit(
                      Number(limit),
                      availableCloudBytes(quota, cloudBytes),
                    ));
                    setLimitError("");
                  } catch (error) {
                    setLimitError(
                      error instanceof Error
                        ? error.message
                        : "Limite invalide.",
                    );
                  }
                }}
              >
                <label htmlFor="storage-limit">Limite Notes en Go</label>
                <div>
                  <input
                    id="storage-limit"
                    type="number"
                    min="0.001"
                    max={
                      availableCloudBytes(quota, cloudBytes) === undefined
                        ? undefined
                        : Math.floor(
                            availableCloudBytes(quota, cloudBytes)! / 1_000_000,
                          ) / 1000
                    }
                    step="0.001"
                    required
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                  />
                  <button className="button secondary" disabled={busy}>
                    Enregistrer
                  </button>
                </div>
              </form>
              {limitError && (
                <p className="access-error" role="alert">
                  {limitError}
                </p>
              )}
              <div className="cloud-account">
                {connection ? (
                  <>
                    <ProviderIcon provider={connection.provider} />
                    <div>
                      <strong>Google Drive</strong>
                      <span>{connection.account}</span>
                    </div>
                    <button className="text-button" onClick={onDisconnect}>
                      Déconnecter
                    </button>
                  </>
                ) : (
                  <>
                    <CloudOff size={22} />
                    <div>
                      <strong>Stockage local</strong>
                      <span>Sans synchronisation sur votre téléphone.</span>
                    </div>
                    <button
                      className="button secondary small"
                      onClick={onConnect}
                      disabled={busy}
                    >
                      Connecter
                    </button>
                  </>
                )}
              </div>
              {connection && (
                <p className="field-note">
                  {quota?.total !== undefined
                    ? `Compte cloud : ${bytes(quota.used)} sur ${bytes(quota.total)} utilisés.`
                    : "Quota global du cloud indisponible avec cette autorisation."}
                </p>
              )}
              <p className="field-note">
                Les versions chiffrées conservées dans le cloud comptent dans la
                limite. Supprimer un message le retire de la version courante.
              </p>
              <p className="field-note">
                La sauvegarde standard contient la clé. Pour partager vos notes, exportez une copie protégée.
              </p>
              <div className="settings-buttons">
                <button
                  className="button secondary"
                  onClick={onExport}
                  disabled={busy}
                >
                  <Download size={16} />
                  Exporter une sauvegarde standard
                </button>
                <button className="button secondary" onClick={onProtectedExport} disabled={busy}>
                  <LockKeyhole size={16} />
                  Exporter une copie protégée
                </button>
                <button
                  className="text-button"
                  onClick={onImport}
                  disabled={busy}
                >
                  Importer une sauvegarde
                </button>
                <button className="text-button" onClick={onOpenDrive} disabled={busy}>
                  Retrouver un coffre sur Drive
                </button>
              </div>
              {
                <button
                  className="text-button danger-text"
                  onClick={onReset}
                  disabled={busy}
                >
                  Supprimer la copie de cet appareil
                </button>
              }
            </>
          )}
          {tab === "about" && (
            <>
              <div className="about-brand">
                <Brand />
                <div>
                  <h3>Notes</h3>
                  <span className="muted">Version {APP_VERSION}</span>
                </div>
              </div>
              <p>
                Un espace personnel pour les notes, les idées et les fichiers
                qu’on veut garder.
              </p>
              <div className="about-features">
                <span>
                  <ShieldCheck size={17} />
                  Chiffrement AES 256 GCM sur l’appareil
                </span>
                <span>
                  <Cloud size={17} />
                  Google Drive ou stockage local
                </span>
                <span>
                  <LockKeyhole size={17} />
                  Aucune base de données utilisateur chez Notes
                </span>
              </div>
              <div className="info-box">
                <span>
                  Projet personnel réalisé rapidement à la demande de plusieurs
                  personnes, avec une aide importante de l’IA. Indépendant de
                  tout travail scolaire et de l’apprentissage de son auteur.
                </span>
              </div>
              <a
                className="button secondary"
                href="https://github.com/arnaudlegoatdesdev/notes"
                target="_blank"
                rel="noreferrer"
              >
                Voir le code sur GitHub
                <ExternalLink size={14} />
              </a>
              {isDesktop && (
                <div className="update-box">
                  <button
                    className="button secondary"
                    onClick={onUpdate}
                    disabled={busy}
                  >
                    <RefreshCw size={15} />
                    Vérifier les mises à jour
                  </button>
                  {update && (
                    <button
                      className="button primary"
                      onClick={onInstall}
                      disabled={busy}
                    >
                      Installer {update.version}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
