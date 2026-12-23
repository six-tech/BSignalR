// One Aspire AppHost serves the whole E2E collection, so collections never run in parallel.
[assembly: CollectionBehavior(DisableTestParallelization = true)]
