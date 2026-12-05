namespace TorrentFlow.Domain;

// Strict: every recorded file must still hold its recorded contents (automatic cleanup, replacement, retirement).
// OwnerExplicit: an owner's Delete with files may remove the same recorded native object even after in-place edits.
// A substituted object is refused under both intents.
public enum DeletionIntent { Strict, OwnerExplicit }
