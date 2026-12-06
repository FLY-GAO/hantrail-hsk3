// The same read-only ranking query runs on D1 and the Node fallback.
// Only the teacher's roster is eligible. XP, retries and unfinished drafts do not rank.
export const TOTAL_STAGES=18*4;
export const LEADERBOARD_SQL=`
WITH stage_scores AS (
  SELECT r.user_id,r.student_code,r.student_name,
    json_extract(CASE WHEN s.type='object' THEN s.value ELSE '{}' END,'$.best') AS best,
    json_type(CASE WHEN s.type='object' THEN s.value ELSE '{}' END,'$.best') AS score_type
  FROM student_roster r JOIN users u ON u.id=r.user_id
  JOIN progress p ON p.user_id=r.user_id
  JOIN json_each(CASE WHEN json_valid(p.data) THEN p.data ELSE '{}' END,'$.lessons') l
    ON l.key IN ('1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18') AND l.type='object'
  JOIN json_each(CASE WHEN l.type='object' THEN l.value ELSE '{}' END) s
    ON s.key IN ('word','listen','sentence','boss') AND s.type='object'
), totals AS (
  SELECT user_id,student_code,student_name,COUNT(*) AS passed_stages,SUM(best) AS score_total
  FROM stage_scores WHERE score_type='integer' AND best BETWEEN 60 AND 100
  GROUP BY user_id,student_code,student_name
), ranked AS (
  SELECT *,RANK() OVER (ORDER BY passed_stages DESC,score_total DESC) AS place FROM totals
)
SELECT user_id,student_code,student_name,passed_stages,score_total,place
FROM ranked ORDER BY passed_stages DESC,score_total DESC,student_code ASC LIMIT 10`;

export function leaderboardResult(rows,viewerId){
  return {totalStages:TOTAL_STAGES,updatedAt:new Date().toISOString(),entries:rows.map(r=>({
    rank:r.place,studentId:r.student_code,name:r.student_name,
    passedStages:r.passed_stages,progressPercent:Math.round(r.passed_stages/TOTAL_STAGES*1000)/10,
    accuracy:Math.round(r.score_total/r.passed_stages*100)/100,isMe:r.user_id===viewerId
  }))};
}
