"""Private Flash warm-up only. Preserve both windows and ACE readiness checks."""


def install(engine):
    class FlashPipeline(engine.Pipeline):
        def run(self, session, packets=None):
            if self.warmup:
                session.options["steps"] = 4
            return super().run(session, packets)

    engine.Pipeline = FlashPipeline


if __name__ == "__main__":
    from acemusic import engine

    install(engine)
    engine.main()
