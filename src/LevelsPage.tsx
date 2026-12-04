import { useState } from "react";
import { Award, Bookmark, Check, Globe2, MessageCircle, RefreshCw, ThumbsUp } from "lucide-react";
import { formatQuota, levelLimits, levelTasks, type LevelProgress } from "../shared/user-levels";
import "./settings.css";
import "./levels.css";

const format = new Intl.NumberFormat("zh-CN");

export default function LevelsPage({ progress, canPublish, onShare, onRefresh }: { progress: LevelProgress; canPublish: boolean; onShare: () => void; onRefresh: () => Promise<void> }) {
  const [refreshing, setRefreshing] = useState(false);
  const { level, approvedSites, commentLikes, favoriteCount, publishedBookmarks = 0 } = progress;
  const quotasByLevel = progress.quotasByLevel ?? levelLimits.map((entry) => ({ ...entry, bookmarks: null }));
  const limits = level === 4 ? null : quotasByLevel[level];
  const favoriteLimit = limits?.favorites ?? null;
  async function refresh() {
    setRefreshing(true);
    try { await onRefresh(); }
    finally { setRefreshing(false); }
  }
  return <div className="settings-page levels-page">
    <header className="settings-page-heading">
      <span className="settings-heading-icon"><Award size={24} aria-hidden="true" /></span>
      <div><h1>等级与权限</h1><p>{limits ? "查看当前额度和升级进度。" : "当前用户组使用额度不限。"}</p></div>
    </header>

    <dl className="levels-overview">
      <div><dt><Award size={16} />当前等级</dt><dd>{level} 级</dd></div>
      <div><dt><MessageCircle size={16} />每条书签的评论额度</dt><dd>{formatQuota(limits?.comments ?? null, "条")}</dd></div>
      <div><dt><Bookmark size={16} />个人收藏</dt><dd>{format.format(favoriteCount)} <span>{favoriteLimit === null ? "个 · 不限" : `/ ${formatQuota(favoriteLimit, "个")}`}</span></dd></div>
      <div><dt><Globe2 size={16} />累计直接发布书签</dt><dd>{canPublish ? <>{format.format(publishedBookmarks)} <span>/ {formatQuota(limits?.bookmarks ?? null, "个")}</span></> : "未开放"}</dd></div>
    </dl>

    {limits && <section className="settings-card levels-tasks" aria-labelledby="levels-progress">
      <div className="levels-section-heading">
        <h2 id="levels-progress">升级进度</h2>
        <div className="levels-actions">
          {level < 3 && <button type="button" className="secondary-button" onClick={onShare}><Globe2 size={15} />提交书签</button>}
          <button type="button" className="icon-button" aria-label="刷新升级进度" title="刷新升级进度" disabled={refreshing} onClick={() => void refresh()}>
            <RefreshCw size={15} className={refreshing ? "spin" : undefined} />
          </button>
        </div>
      </div>
      <ol className="levels-steps">
        {levelTasks.map((task, index) => {
          const target = index + 1;
          const completed = level >= target;
          const current = level === index;
          const milestones = [
            { label: "书签通过审核", value: approvedSites, target: task.approvedSites, Icon: Globe2 },
            { label: "评论收到的赞", value: commentLikes, target: task.commentLikes, Icon: ThumbsUp },
          ].filter((item) => item.target > 0);
          return <li key={target} className={current ? "levels-step current" : "levels-step"} aria-current={current ? "step" : undefined}>
            <div className="levels-step-heading">
              <h3>{index} 级 → {target} 级</h3>
              {completed ? <span className="levels-step-done"><Check size={14} />已完成</span> : current ? <span>进行中</span> : null}
            </div>
            {milestones.map(({ label, value, target: required, Icon }) => <div className="levels-milestone" key={label}>
              <div><span><Icon size={15} aria-hidden="true" />{label}</span>
                <span>{completed ? `目标 ${required}` : `${format.format(value)} / ${required}`}</span></div>
              {!completed && <progress aria-label={`升到 ${target} 级：${label}`} value={Math.min(value, required)} max={required} />}
            </div>)}
          </li>;
        })}
      </ol>
      <p className="levels-note">累计通过审核 {format.format(approvedSites)} 条书签，收到 {format.format(commentLikes)} 个有效评论赞。</p>
    </section>}

    <section className="settings-card" aria-labelledby="levels-permissions">
      <div className="levels-section-heading"><h2 id="levels-permissions">各等级额度</h2></div>
      <table className="levels-table">
        <thead><tr><th scope="col">等级</th><th scope="col">单条书签评论</th><th scope="col">个人收藏</th><th scope="col">累计直接发布</th></tr></thead>
        <tbody>{quotasByLevel.map((entry, index) => <tr className={index === level ? "current" : undefined} key={index}>
          <th scope="row">{index} 级 {index === level && <span className="settings-badge">当前</span>}</th>
          <td>{formatQuota(entry.comments, "条")}</td><td>{formatQuota(entry.favorites, "个")}</td><td>{formatQuota(entry.bookmarks, "个")}</td>
        </tr>)}
          {!limits && <tr className="current"><th scope="row">4 级 <span className="settings-badge">当前</span></th><td>不限</td><td>不限</td><td>不限</td></tr>}
        </tbody>
      </table>
    </section>
  </div>;
}
