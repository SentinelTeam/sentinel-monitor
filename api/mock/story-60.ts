// Story 60 as stored on 2026-10-05: all 21 items, copied from the database (read-only) for the mock.
// The most-evidenced story so far; it has two Reddit threads, restatements and a Russian-language source.
import type { StoryItem } from '../contract';

export const STORY_60_ITEMS: StoryItem[] = [
  {
    "id": "reddit_post:34707",
    "kind": "reddit_post",
    "role": "restatement",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "France school protests escalate into ‘urban violence’ as PM calls crisis cabinet meeting | France",
    "url": "https://www.reddit.com/r/worldnews/comments/1wvcrre/france_school_protests_escalate_into_urban/",
    "publishedAt": "2026-10-01T22:08:02.000Z",
    "note": "The headline reiterates that the French school protests escalated into violence, without adding substantive details.",
    "thread": null
  },
  {
    "id": "reddit_post:34710",
    "kind": "reddit_post",
    "role": "restatement",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "Hundreds of French schools to stay closed after violent student protests",
    "url": "https://www.reddit.com/r/worldnews/comments/1wvr9rm/hundreds_of_french_schools_to_stay_closed_after/",
    "publishedAt": "2026-10-02T11:23:54.000Z",
    "note": "The headline repeats that hundreds of French schools will remain closed after violent student protests.",
    "thread": null
  },
  {
    "id": "reddit_post:41033",
    "kind": "reddit_post",
    "role": "restatement",
    "source": "r/qualitynews",
    "sourceType": "social",
    "text": "Students and police clash as France struggles to quell school protests",
    "url": "https://www.reddit.com/r/qualitynews/comments/1wvvfcr/students_and_police_clash_as_france_struggles_to/",
    "publishedAt": "2026-10-02T14:35:21.000Z",
    "note": "The headline reiterates already reported clashes between students and police but provides no new facts or figures.",
    "thread": null
  },
  {
    "id": "news_article:10490",
    "kind": "news_article",
    "role": "evidence",
    "source": "rss:bbc-russian",
    "sourceType": "news",
    "text": "Протесты школьников во Франции: ранены десятки работников школ и сотни полицейских",
    "url": "https://www.bbc.com/russian/articles/cqvg04mmz020o?at_medium=RSS&at_campaign=rss",
    "publishedAt": "2026-10-02T17:02:57.000Z",
    "note": "Reports dozens of school workers and hundreds of police injured and says the unrest began as protests over poor school conditions.",
    "thread": null
  },
  {
    "id": "news_article:10798",
    "kind": "news_article",
    "role": "evidence",
    "source": "rss:rt",
    "sourceType": "news",
    "text": "Teen arrested over flamethrower attack during student unrest in France (VIDEO)",
    "url": "https://www.rt.com/news/646688-teen-arrested-over-flamethrower-attack/",
    "publishedAt": "2026-10-04T01:25:05.000Z",
    "note": "Adds that the arrested teenager allegedly used an aerosol can as an improvised flamethrower against a woman.",
    "thread": null
  },
  {
    "id": "news_article:11013",
    "kind": "news_article",
    "role": "restatement",
    "source": "galerts",
    "sourceType": "news",
    "text": "French high school students on the march - Red Flag",
    "url": "https://redflag.org.au/article/french-high-school-students-on-the-march/",
    "publishedAt": "2026-10-04T14:36:02.000Z",
    "note": "Describes student blockades at a French high school but the excerpt adds no substantive new details about the wider protests.",
    "thread": null
  },
  {
    "id": "news_article:11007",
    "kind": "news_article",
    "role": "evidence",
    "source": "galerts",
    "sourceType": "news",
    "text": "France: High School Students, Civil Service Unions, and Firefighters Unite in Blockades",
    "url": "https://www.leftvoice.org/france-students-unions-firefighters-blockades/",
    "publishedAt": "2026-10-04T16:13:43.000Z",
    "note": "Adds that teachers and education workers joined some blockades, with civil service unions and firefighters also participating.",
    "thread": null
  },
  {
    "id": "news_article:10100",
    "kind": "news_article",
    "role": "evidence",
    "source": "rss:ndtv",
    "sourceType": "news",
    "text": "Nearly 500 Schools In France To Be Closed Monday Over Student Protests",
    "url": "https://www.ndtv.com/world-news/nearly-500-schools-in-france-to-be-closed-monday-over-student-protests-12138364",
    "publishedAt": "2026-10-04T18:16:32.000Z",
    "note": "Reports that 400–500 high schools will suspend lessons and that 24 have been burned or ransacked, citing France's education minister.",
    "thread": null
  },
  {
    "id": "reddit_comment:26817",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "A lot of people are starting to be revolted by the attitude of the police with many incidents such as this one and many cops disguised as civilians officially recognized throwing grenades or breaking things.   \nLeft leaning parties are actually gaining ground. Neutral myself.",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/pdv0r3t/",
    "publishedAt": "2026-10-04T18:46:14.000Z",
    "note": "The commenter alleges police misconduct and civilian disguises while offering a political interpretation, but provides no verification.",
    "thread": {
      "id": "34706",
      "title": "[ Removed by moderator ]",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/"
    }
  },
  {
    "id": "reddit_comment:26742",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "“The government said the grievances were legitimate but condemned what it called “urban violence”. On Sunday, police detained a 16-year-old in relation to an assault of a teacher in La Ciotat, a town on the southern coast between Marseille and Toulon. The teacher, 59, was >!douse",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdv3tff/",
    "publishedAt": "2026-10-04T18:58:37.000Z",
    "note": "The quoted report says a 16-year-old was detained after a 59-year-old teacher was doused with gasoline and struck during a protest in La Ciotat.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26706",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "An investigation has been opened for murder tentative, but it will take a long time. It was an illegal move from the police. ",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/pdv5csf/",
    "publishedAt": "2026-10-04T19:04:48.000Z",
    "note": "The commenter claims an attempted-murder investigation was opened into an allegedly illegal police action, without citing a source.",
    "thread": {
      "id": "34706",
      "title": "[ Removed by moderator ]",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/"
    }
  },
  {
    "id": "reddit_comment:26682",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "The use of force is very disproportionate. You're not supposed to fire a 40mm into someone's face from 6 feet away. Not under these circumstances anyway. \n\nWe want police to do their jobs but this isn't it.",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/pdv6f3u/",
    "publishedAt": "2026-10-04T19:09:05.000Z",
    "note": "The commenter alleges police fired a 40mm projectile into someone's face from close range, adding an unverified account of excessive force.",
    "thread": {
      "id": "34706",
      "title": "[ Removed by moderator ]",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/"
    }
  },
  {
    "id": "reddit_comment:26614",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "Well, the dude attacked the police. Might still be excessive but not mentioning that seems to be a bit disengenous.\n",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/pdv9wv3/",
    "publishedAt": "2026-10-04T19:23:08.000Z",
    "note": "The commenter says the injured person had attacked police, offering an unverified counterpoint about the disputed use-of-force incident.",
    "thread": {
      "id": "34706",
      "title": "[ Removed by moderator ]",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/"
    }
  },
  {
    "id": "reddit_comment:26600",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "Dude threw a kick in the (protected) legs; got shot by a grenade at 3m distance and lost his jaws. This is clearly an illegal and disproportionate practice which is why an investigation was open.",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/pdvaz4u/",
    "publishedAt": "2026-10-04T19:27:20.000Z",
    "note": "The commenter alleges a person who kicked at police was struck in the jaw by a grenade fired from about three metres away and says an investigation opened.",
    "thread": {
      "id": "34706",
      "title": "[ Removed by moderator ]",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxmwsg/watch_outrage_in_france_after_teen_protester_shot/"
    }
  },
  {
    "id": "reddit_comment:26563",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "About students : yes, it could, and it could not. Anyway considering the large number of students in the street, there are really few people doing stupid stuff. And it's a shame media only report that while the movement is legitimate.\n\nAbout schools : I didn't say that's the case",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdvcvt7/",
    "publishedAt": "2026-10-04T19:35:02.000Z",
    "note": "Adds a former teacher’s perspective that the movement is legitimate, serious misconduct is limited and poor neighborhoods face education underinvestment.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26555",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": ">good students are almost happy because they can prepare to the exams at home\n\n... Preparing with what material exactly ? We're not talking about a couple hours not being taught here, we're speaking teachers' positions not being filled and entire subjects not being covered at all",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdvdbsl/",
    "publishedAt": "2026-10-04T19:36:51.000Z",
    "note": "Adds claims that unfilled teaching posts have left some subjects uncovered for entire semesters, complicating exam preparation.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26532",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "This, even [our news is 75% about the protestors' violence](https://www.acrimed.org/Au-JT-de-France-2-poubelles-brulees-partout). Let's not forget a huge majority of our news is either billionnaire-owned or state-owned, and both hate the common rabble with passion.",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdve51j/",
    "publishedAt": "2026-10-04T19:40:08.000Z",
    "note": "Adds a media-criticism angle, citing an Acrimed article to argue that French coverage disproportionately emphasizes protester violence.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26502",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "There's a video of a cop drowning a kid. Another kid lost an eye to a flash ball. Another lost several teeth and has a broken jaw because of a flashball. A girl was strangled. A car drove several times through a crowd using teargas. Kids have denounced violent treatment by cops w",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdvf6e9/",
    "publishedAt": "2026-10-04T19:44:20.000Z",
    "note": "Adds unverified allegations of serious injuries, mistreatment in detention and provocation by police during the protests.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26499",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "Lots of the vandalism coming from external agitators. Don't take my word for it, that's coming from state-owned media : \n\n>A second important observation is that “the proportion of adults among those taken into custody has continued to rise throughout the week.” Of the 50 individ",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdvffds/",
    "publishedAt": "2026-10-04T19:45:20.000Z",
    "note": "Adds figures attributed to state-owned media showing 22 adults among 50 detainees in Reims and a claim that organized groups fueled violence.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26403",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "The news was debunked. The french article said that he was lightly splashed with petrol while pouring it between containers. Nobody was doused in petrol. Nobody wanted to burn anybody. \n\nThe news was reported on the Jerusalem post (!!), and posted on Reddit few days ago, you can ",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdvj0ox/",
    "publishedAt": "2026-10-04T20:00:12.000Z",
    "note": "Disputes a separate report that someone was doused in petrol, claiming the underlying French account described only a light accidental splash.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  },
  {
    "id": "reddit_comment:26398",
    "kind": "reddit_comment",
    "role": "evidence",
    "source": "r/worldnews",
    "sourceType": "social",
    "text": "Oh, the one infiltrating groups of students are not protester.... They're cops, as shown by the multiple videos of cops dressed as teenagers causing ruckus, shooting stuff at cops (and one was pictured by a deputy) smashing store fronts while their colleague wait for them (now ve",
    "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/pdvj6zq/",
    "publishedAt": "2026-10-04T20:00:55.000Z",
    "note": "Adds an unverified allegation that plainclothes police infiltrated student groups and committed vandalism to discredit protesters.",
    "thread": {
      "id": "605",
      "title": "More than 400 schools in France to be closed on Monday as more protests planned | France",
      "url": "https://www.reddit.com/r/worldnews/comments/1wxkszx/more_than_400_schools_in_france_to_be_closed_on/"
    }
  }
];
