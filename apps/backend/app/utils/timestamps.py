def format_timestamp(seconds: float) -> str:
    """Format a non-negative offset in seconds as zero-padded `MM:SS`."""
    minutes, secs = divmod(max(0, int(seconds)), 60)
    return f"{minutes:02d}:{secs:02d}"
