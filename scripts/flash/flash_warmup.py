"""Private Flash warm-up only. Preserve both windows and ACE readiness checks."""


def install(flash_mod):
    class FlashPipeline(flash_mod.Flash):
        def run(self, session, *args, **kwargs):
            if self.warmup:
                session.options["steps"] = 4
            return super().run(session, *args, **kwargs)

    flash_mod.Flash = FlashPipeline


if __name__ == "__main__":
    from acemusic import engine, flash

    install(flash)
    engine.main()
