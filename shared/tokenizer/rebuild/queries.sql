-- name: SearchRebuildProgress :one
SELECT source, target, desired, cursor, high_water FROM search_rebuild WHERE id = 1;

-- name: AdvanceSearchRebuild :exec
UPDATE search_rebuild SET cursor = @cursor WHERE id = 1;
